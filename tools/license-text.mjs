import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const LICENSE_PATH = { electron: 'dist/LICENSE' }
const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING)(\.|$)/i

export function licenseText(name, dir) {
  const override = LICENSE_PATH[name]
  if (override && existsSync(join(dir, override))) {
    return readFileSync(join(dir, override), 'utf8').trim()
  }
  const texts = readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => readFileSync(join(dir, file), 'utf8').trim())
    .filter(Boolean)
  const unique = [...new Set(texts)]
  if (unique.length > 0) return unique.join('\n\n')
  if (name === 'saxes') {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (pkg.version !== '6.0.0')
      throw new Error(`Review the missing license text for saxes@${pkg.version}.`)
    return readFileSync(
      new URL('../packaging/licenses/saxes-6.0.0-LICENSE.txt', import.meta.url),
      'utf8',
    ).trim()
  }
  return null
}
