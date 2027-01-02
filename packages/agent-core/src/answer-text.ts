const tagStarts = ['think', 'thinking', 'reasoning', 'analysis'].flatMap((name) => [
  '<' + name,
  '</' + name,
])

/**
 * Some gateways put private blocks in the assistant's text stream. Hold only
 * possible tag prefixes between deltas, so no partial opener reaches the UI.
 * Each instance belongs to one model response, including responses before tools.
 */
export class AnswerText {
  private pending = ''
  private hidden: string[] = []
  private code = ''
  private ticks = ''

  constructor(private readonly onReasoning?: (text: string) => void) {}

  push(delta: string): string {
    if (!this.pending && !this.hidden.length && !this.ticks && !/[<`~]/.test(delta)) return delta
    const input = this.pending + delta
    this.pending = ''
    let visible = ''
    let reasoning = ''
    const append = (text: string) => {
      if (!this.hidden.length) visible += text
      else if (this.onReasoning) reasoning += text
    }
    for (let i = 0; i < input.length;) {
      const char = input[i]!
      if (!this.hidden.length) {
        // Keep literal markup in inline code and fenced examples. A delimiter
        // can itself be spread across several chunks.
        if (this.ticks && char !== this.ticks[0]) {
          if (!this.code && (this.ticks[0] === '`' || this.ticks.length >= 3))
            this.code = this.ticks
          else if (this.ticks === this.code) this.code = ''
          this.ticks = ''
        }
        if (char === '`' || char === '~') this.ticks += char
      }
      if (char !== '<' || this.code) {
        append(char)
        i++
        continue
      }
      const candidate = input.slice(i, i + 32).toLowerCase()
      const match = /^<(\/?)(think|thinking|reasoning|analysis)\s*>/.exec(candidate)
      if (match) {
        const name = match[2]!
        if (!match[1]) this.hidden.push(name)
        else if (this.hidden.at(-1) === name) this.hidden.pop()
        i += match[0].length
        continue
      }
      if (
        candidate.length < 32 &&
        tagStarts.some((tag) => tag.startsWith(candidate) || candidate.trimEnd() === tag)
      ) {
        this.pending = input.slice(i)
        break
      }
      append(char)
      i++
    }
    if (reasoning) this.onReasoning?.(reasoning)
    return visible
  }

  finish(): string {
    // An unterminated private block stays private even if the model hit its cap.
    return this.hidden.length ? '' : this.pending
  }
}

export function visibleAnswer(text: string): string {
  if (!text.includes('<')) return text
  const answer = new AnswerText()
  return answer.push(text) + answer.finish()
}
