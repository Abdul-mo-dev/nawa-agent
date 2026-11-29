// Modified for Nawa: adapted linked Markdown notes and navigation.
/**
 * Creating the note an unresolved `[[target]]` names — the write half of the
 * wiki family. Resolution (`wiki-resolve.ts`) answers for a name that is
 * already on disk; this closes the loop for one that is not, so a link
 * written a minute ago resolves the next time anyone reads it.
 *
 * Placement follows the resolver's own lookup order: a target carrying a
 * directory is vault-rooted (`[[folder/Note]]` -> `<root>/folder/Note.md`,
 * the way `resolveWikiLinks` reads it), a bare name lands beside the open
 * document — the first place the resolver looks. The file that comes into
 * being is empty: it is a destination, not a document.
 */
import { mkdir, lstat, open } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'

import { safeWikiPath } from './wiki-paths'
import { splitTarget } from './wiki-resolve'

/** characters no file name can carry; Windows names the set, the rest inherit it */
const ILLEGAL_NAME_CHARS = /[/\\:*?"<>|]/g

/**
 * One directory segment of a created note's path, safe to join on every
 * supported filesystem. The same replacement the AI auto-naming save path
 * uses, plus a trimmed tail: Windows refuses names that end in a dot or a
 * space, and `Note.` + `.md` would spell a double dot.
 */
function sanitizeSegment(segment: string): string {
  let cleaned = Array.from(segment)
    .map((char) => (char.charCodeAt(0) < 32 ? '_' : char))
    .join('')
    .replace(ILLEGAL_NAME_CHARS, '_')
    .replace(/[. ]+$/, '')
  while (Buffer.byteLength(cleaned) > 230) cleaned = Array.from(cleaned).slice(0, -1).join('')
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(cleaned)) cleaned = `_${cleaned}`
  return cleaned === '' ? '_' : cleaned
}

export interface CreateNoteOptions {
  /** the vault root a directory-carrying target lands under */
  root: string
  /** directory of the open document; a bare name is created here, '' for an untitled one */
  fromDir: string
}

export interface CreatedNote {
  /** absolute path of the note, created or already there */
  path: string
  /**
   * the spelling a link to it resolves by: the sanitized stem, with its
   * directories kept (`folder/Note`) so a bare name cannot land on a
   * same-named note found earlier in the lookup order
   */
  target: string
  /** the `#Heading` part of the target, for the caller to open on */
  fragment: string
  /** false when a file already occupied the path and nothing was written */
  created: boolean
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Create (or find) the note `target` names; null when the target cannot name
 * a note at all — empty (`[[#Heading]]` addresses this document), climbing
 * out with `..`, or absolute. A file already at the path is returned as is,
 * never touched.
 */
export async function createWikiNote(
  target: string,
  options: CreateNoteOptions,
): Promise<CreatedNote | null> {
  const { name, fragment } = splitTarget(target)
  if (!name) return null
  // the gate the resolver applies before a name reaches the filesystem:
  // nothing created here may reach outside the vault
  if (isAbsolute(name) || /^[A-Za-z]:[\\/]/.test(name) || name.split(/[\\/]/).includes('..'))
    return null
  const segments = name
    .split(/[\\/]/)
    .filter((segment) => segment !== '' && segment !== '.')
    .map(sanitizeSegment)
  if (segments.length === 0) return null
  const base = segments[segments.length - 1]!
  if (extname(base) && !['.md', '.markdown', '.txt'].includes(extname(base).toLowerCase()))
    return null
  // resolution's own candidate rule, mirrored exactly: an extension is the
  // file as written, a bare stem stands for `<stem>.md`
  const fileName = extname(base) ? base : `${base}.md`
  const dir =
    segments.length > 1
      ? options.root
        ? join(options.root, ...segments.slice(0, -1))
        : null
      : options.fromDir || options.root
  if (!dir) return null
  const path = join(dir, fileName)
  const linkTarget = [...segments.slice(0, -1), base].join('/')
  const root = segments.length > 1 ? options.root : options.fromDir || options.root
  await mkdir(root, { recursive: true })
  // Check every requested directory segment before creating or entering it.
  let checked = root
  for (const segment of segments.slice(0, -1)) {
    checked = join(checked, segment)
    try {
      await mkdir(checked)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const info = await lstat(checked)
    if (!info.isDirectory() || info.isSymbolicLink() || !(await safeWikiPath(checked, root)))
      return null
  }
  if (!(await safeWikiPath(dir, root))) return null
  try {
    // Exclusive creation is essential: a stat followed by atomic rename can
    // overwrite a note created by another tab between those two operations.
    const handle = await open(path, 'wx', 0o600)
    await handle.close()
    return { path, target: linkTarget, fragment, created: true }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return (await fileExists(path)) && (await safeWikiPath(path, root))
      ? { path, target: linkTarget, fragment, created: false }
      : null
  }
}
