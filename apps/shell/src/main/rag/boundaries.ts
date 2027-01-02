import { terms } from './lexical'
import type { EmbeddingProvider } from './embedding'

type Count = (text: string) => Promise<number>

/** Exclude per-request special tokens/reserves. Never allow overlap to stall the cursor. */
export async function suffixLength(
  chars: string[],
  budget: number,
  count: Count,
  overhead: number,
) {
  if (!budget) return 0
  let low = 1,
    high = chars.length - 1,
    best = 0
  while (low <= high) {
    const n = Math.floor((low + high) / 2)
    if ((await count(chars.slice(-n).join(''))) - overhead <= budget) {
      best = n
      low = n + 1
    } else high = n - 1
  }
  return best
}

function vocabulary(text: string) {
  return new Set(
    terms(text).filter(
      (t) => t.length > 2 || /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}]/u.test(t),
    ),
  )
}
function similarity(a: Set<string>, b: Set<string>) {
  let matches = 0
  for (const word of a) if (b.has(word)) matches++
  return matches / Math.sqrt(Math.max(1, a.size * b.size))
}
export function topicChange(left: string, right: string) {
  const a = vocabulary(left.slice(-480)),
    b = vocabulary(right.slice(0, 480))
  return a.size >= 10 && b.size >= 10 && similarity(a, b) < 0.06
}

/** Prefer a drop in cohesion between neighboring sentence windows near the token limit.
 * Native mode can compare meanings without sending extra text to a server. */
export async function boundary(
  chars: string[],
  start: number,
  take: number,
  prose: boolean,
  native?: EmbeddingProvider,
) {
  const candidates: number[] = []
  for (let i = Math.ceil(take * 0.6); i <= take; i++) {
    const at = start + i
    if (
      chars[at - 1] === '\n' ||
      (prose &&
        (/[。！？؟]/u.test(chars[at - 1]!) ||
          (/[.!?]/.test(chars[at - 1]!) && /\s/.test(chars[at] ?? ''))))
    )
      candidates.push(i)
  }
  if (!candidates.length) return take
  if (!prose || candidates.length === 1) return candidates.at(-1)!
  const windows = candidates.slice(native ? -3 : -6).map((n) => {
    const at = start + n
    return {
      n,
      left: chars.slice(Math.max(start, at - 112), at).join(''),
      right: chars.slice(at, at + 112).join(''),
    }
  })
  const vectors =
    native &&
    (await native.embed(windows.flatMap((w) => ['passage: ' + w.left, 'passage: ' + w.right])))
  let best = -Infinity,
    cut = take
  for (const [i, w] of windows.entries()) {
    const cohesion = vectors
      ? vectors[2 * i]!.vector.reduce((sum, v, j) => sum + v * vectors[2 * i + 1]!.vector[j]!, 0)
      : similarity(vocabulary(w.left), vocabulary(w.right))
    const score = -cohesion + (0.16 * w.n) / take + (w.left.endsWith('\n\n') ? 0.08 : 0)
    if (score >= best) {
      best = score
      cut = w.n
    }
  }
  return cut
}
