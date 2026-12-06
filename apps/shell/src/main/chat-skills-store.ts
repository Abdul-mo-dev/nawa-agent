import { lstat, mkdir, open, opendir, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import JSZip from 'jszip'
import { assertZipInflatesWithinLimits } from '@nawa/zip-gate'
import {
  classifySkill,
  parseSkillFrontmatter,
  parseSkillRequirements,
  snapshotAttachedSkills,
  type AttachedSkill,
} from '@nawa/agent-core'
import type { ChatSkillSummary } from '@nawa/agent-core/chat-skills-api'

export const SKILL_IMPORT_LIMITS = {
  bytes: 10 * 1024 * 1024,
  entries: 512,
  depth: 8,
  markdownBytes: 128 * 1024,
  installed: 256,
} as const
const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
function validPart(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value &&
    value !== '.' &&
    value !== '..' &&
    value.length <= 200 &&
    !/[\\/:*?"<>|]/.test(value) &&
    !/[. ]$/.test(value) &&
    !reserved.test(value) &&
    !Array.from(value).some((char) => char.charCodeAt(0) < 32)
  )
}
function validId(value: unknown): value is string {
  return validPart(value) && !value.startsWith('.')
}
function parts(path: string): string[] {
  const list = path.split('/')
  if (isAbsolute(path) || list.length > SKILL_IMPORT_LIMITS.depth || !list.every(validPart))
    throw new Error('The skill contains an unsafe file name.')
  return list
}
function within(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path))
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}
async function readBounded(path: string, cap: number): Promise<Buffer> {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1 || info.size > cap)
    throw new Error('The skill file is unsafe or exceeds the import size limit.')
  const file = await open(path, 'r')
  try {
    const opened = await file.stat()
    if (!opened.isFile() || opened.nlink > 1 || opened.size > cap)
      throw new Error('The skill file exceeds the size limit.')
    const buffer = Buffer.alloc(Math.min(cap, opened.size) + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > cap || length > opened.size)
      throw new Error('The skill changed or exceeds the size limit.')
    return buffer.subarray(0, length)
  } finally {
    await file.close()
  }
}
type ImportFiles = Map<string, Buffer>

/** Only explicit imports under app-owned userData are discoverable by chat. */
export class ChatSkillsStore {
  readonly root: string
  constructor(userData: string) {
    this.root = resolve(userData, 'skills')
  }

  private async directory(id?: string): Promise<string> {
    if (id !== undefined && !validId(id)) throw new Error('Unknown imported skill.')
    const rootInfo = await lstat(this.root)
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink())
      throw new Error('The skills folder is unavailable.')
    const realRoot = await realpath(this.root)
    if (relative(realRoot, this.root) !== '') throw new Error('The skills folder changed.')
    if (id === undefined) return this.root
    const path = resolve(this.root, id)
    const info = await lstat(path)
    if (
      !within(this.root, path) ||
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      !within(realRoot, await realpath(path))
    )
      throw new Error('Unknown imported skill.')
    return path
  }

  private async describe(id: string): Promise<ChatSkillSummary & { body: string }> {
    const dir = await this.directory(id)
    const text = (
      await readBounded(join(dir, 'SKILL.md'), SKILL_IMPORT_LIMITS.markdownBytes)
    ).toString('utf8')
    const data = parseSkillFrontmatter(text)
    if (!data || data.name.length > 255 || data.description.length > 2048)
      throw new Error('SKILL.md needs a name, description and instruction body.')
    snapshotAttachedSkills([{ name: data.name, body: data.body }])
    const requirements = parseSkillRequirements(data.extra)
    return {
      id,
      name: data.name,
      description: data.description,
      relevant: classifySkill(data.name, data.description).relevant,
      body: data.body,
      ...(requirements ? { requirements } : {}),
    }
  }

  async list(): Promise<ChatSkillSummary[]> {
    const out: ChatSkillSummary[] = []
    try {
      await this.directory()
    } catch {
      return out
    }
    let visited = 0
    for await (const entry of await opendir(this.root)) {
      if (
        ++visited > SKILL_IMPORT_LIMITS.installed * 4 ||
        out.length >= SKILL_IMPORT_LIMITS.installed
      )
        break
      if (!entry.isDirectory() || !validId(entry.name)) continue
      try {
        const { body: _body, ...summary } = await this.describe(entry.name)
        out.push(summary)
      } catch {
        /* An invalid entry must not hide other skills. */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  async resolve(ids: readonly string[]): Promise<AttachedSkill[]> {
    return (await this.snapshots(ids)).map(({ name, body }) => ({ name, body }))
  }

  /** Resolve metadata and instruction bodies together, once, for an accepted task. */
  async snapshots(ids: readonly string[]): Promise<Array<ChatSkillSummary & { body: string }>> {
    if (
      !Array.isArray(ids) ||
      ids.length > 4 ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => typeof id === 'string' && validId(id))
    )
      throw new Error('Invalid selected skills.')
    const skills: Array<ChatSkillSummary & { body: string }> = []
    for (const id of ids) {
      const skill = await this.describe(id)
      skills.push(skill)
    }
    snapshotAttachedSkills(skills)
    return skills.map((skill) => Object.freeze({ ...skill }))
  }

  private async install(id: string, files: ImportFiles): Promise<ChatSkillSummary> {
    if (!validId(id)) throw new Error('The skill name cannot be used as a folder name.')
    const markdown = files.get('SKILL.md')
    const data = markdown && parseSkillFrontmatter(markdown.toString('utf8'))
    if (
      !data ||
      markdown!.length > SKILL_IMPORT_LIMITS.markdownBytes ||
      data.name.length > 255 ||
      data.description.length > 2048
    )
      throw new Error('SKILL.md needs name and description frontmatter.')
    snapshotAttachedSkills([{ name: data.name, body: data.body }])
    parseSkillRequirements(data.extra)
    await mkdir(this.root, { recursive: true })
    await this.directory()
    if ((await this.list()).length >= SKILL_IMPORT_LIMITS.installed)
      throw new Error('The installed skill limit has been reached.')
    const destination = resolve(this.root, id)
    if (!within(this.root, destination) || dirname(destination) !== this.root)
      throw new Error('Invalid skill destination.')
    try {
      await mkdir(destination)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error('A skill with this folder name is already imported.', { cause: error })
      throw error
    }
    try {
      // Publish SKILL.md last; an incomplete import is never attachable.
      for (const [name, bytes] of [...files].sort(
        ([a], [b]) => Number(a === 'SKILL.md') - Number(b === 'SKILL.md'),
      )) {
        const target = join(destination, ...parts(name))
        await mkdir(dirname(target), { recursive: true })
        const publish = name === 'SKILL.md'
        const temporary = publish ? join(destination, '.skill-import') : target
        const file = await open(temporary, 'wx', 0o600)
        try {
          await file.writeFile(bytes)
        } finally {
          await file.close()
        }
        if (publish) await rename(temporary, target)
      }
      const { body: _body, ...summary } = await this.describe(id)
      return summary
    } catch (error) {
      // destination was exclusively created above and verified beneath our root.
      await this.directory(id)
      await rm(destination, { recursive: true, force: true })
      throw error
    }
  }

  async importMarkdown(path: string): Promise<ChatSkillSummary> {
    const bytes = await readBounded(path, SKILL_IMPORT_LIMITS.markdownBytes)
    const data = parseSkillFrontmatter(bytes.toString('utf8'))
    const id = [data?.name ?? '', basename(path, extname(path))].find(validId)
    if (!id) throw new Error('The skill needs a valid name.')
    return this.install(id, new Map([['SKILL.md', bytes]]))
  }

  async importFolder(path: string): Promise<ChatSkillSummary> {
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error('Skill imports require a folder without symlinks or junctions.')
    const files: ImportFiles = new Map()
    let bytes = 0,
      entries = 0
    const visit = async (dir: string, prefix: string) => {
      for await (const entry of await opendir(dir)) {
        if (++entries > SKILL_IMPORT_LIMITS.entries)
          throw new Error('The skill has too many files.')
        const name = prefix + entry.name
        parts(name)
        const absolute = join(dir, entry.name)
        const child = await lstat(absolute)
        if (child.isSymbolicLink()) throw new Error('Skill imports refuse symlinks and junctions.')
        if (child.isDirectory()) await visit(absolute, name + '/')
        else {
          const content = await readBounded(absolute, SKILL_IMPORT_LIMITS.bytes - bytes)
          bytes += content.length
          files.set(name, content)
        }
      }
    }
    await visit(path, '')
    return this.install(basename(resolve(path)), files)
  }

  async importZip(path: string): Promise<ChatSkillSummary> {
    const bytes = await readBounded(path, SKILL_IMPORT_LIMITS.bytes)
    await assertZipInflatesWithinLimits(bytes, {
      maxParts: SKILL_IMPORT_LIMITS.entries,
      maxPartBytes: SKILL_IMPORT_LIMITS.bytes,
      maxTotalBytes: SKILL_IMPORT_LIMITS.bytes,
    })
    const zip = await JSZip.loadAsync(bytes)
    const entries = Object.values(zip.files)
    const names = new Set<string>()
    for (const entry of entries) {
      const original =
        (entry as JSZip.JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName ??
        entry.name
      parts(original.replace(/\/$/, ''))
      if (
        original !== entry.name ||
        names.has(entry.name.toLowerCase()) ||
        (Number(entry.unixPermissions) & 0o170000) === 0o120000
      )
        throw new Error('The skill archive contains unsafe or duplicate entries.')
      names.add(entry.name.toLowerCase())
    }
    const files = entries.filter((entry) => !entry.dir)
    const roots = new Set(files.map((entry) => entry.name.split('/')[0]!))
    const prefix = files.some((entry) => entry.name === 'SKILL.md')
      ? ''
      : roots.size === 1
        ? [...roots][0]! + '/'
        : ''
    const id = prefix ? prefix.slice(0, -1) : basename(path, extname(path))
    const imported: ImportFiles = new Map()
    for (const entry of files)
      imported.set(entry.name.slice(prefix.length), await entry.async('nodebuffer'))
    return this.install(id, imported)
  }

  async remove(id: string): Promise<void> {
    const directory = await this.directory(id)
    await this.describe(id)
    // The resolved target is a direct child of the verified app-owned skills root.
    await rm(directory, { recursive: true, force: false })
  }
}
