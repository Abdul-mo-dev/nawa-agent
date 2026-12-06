// Modified for Nawa: product branding and upgrade compatibility.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packagesRoot = join(root, 'packages')
const appsRoot = join(root, 'apps')
const sourceFiles = []
const appLayers = ['renderer', 'preload', 'shared', 'client', 'main', 'application']
// The CLI applies the same editor operations headlessly for Docs and Markdown.
const cliEditorSources = new Map([
  [
    'packages/cli/src/formats/docx.ts',
    /^apps\/docs\/src\/renderer\/(?:ai\/|editor\/|i18n\/locale$)/,
  ],
  ['packages/cli/src/formats/docx-sections.ts', /^apps\/docs\/src\/renderer\/(?:ai\/|editor\/)/],
  [
    'packages/cli/src/formats/markdown.ts',
    /^apps\/markdown\/src\/renderer\/(?:editor\/|export\/docxExport$)/,
  ],
])

function collect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      collect(path)
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
      sourceFiles.push(path)
    }
  }
}

for (const pkg of readdirSync(packagesRoot, { withFileTypes: true })) {
  if (pkg.isDirectory()) collect(join(packagesRoot, pkg.name, 'src'))
}

const appPackages = new Set(
  readdirSync(appsRoot, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(appsRoot, entry.name, 'package.json')),
    )
    .map((entry) => entry.name),
)
for (const app of appPackages) {
  for (const layer of appLayers) {
    const directory = join(appsRoot, app, 'src', layer)
    if (existsSync(directory)) collect(directory)
  }
}
const violations = []
const browserGlobals = new Set([
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'navigator',
  'requestAnimationFrame',
  'cancelAnimationFrame',
])

for (const file of sourceFiles) {
  const fromPath = relative(root, file).split(sep).join('/')
  const sharedPackage = fromPath.startsWith('packages/')
  const layer = /^apps\/[^/]+\/src\/([^/]+)\//.exec(fromPath)?.[1]
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)

  function check(specifier, node) {
    if (!specifier) return
    const [, workspaceName, workspacePath] = /^@nawa\/([^/]+)(?:\/(.*))?$/.exec(specifier) ?? []
    const target = specifier.startsWith('.')
      ? relative(root, resolve(dirname(file), specifier))
          .split(sep)
          .join('/')
      : ''
    const parts = target.split('/')
    const appTarget = parts[0] === 'apps' || appPackages.has(workspaceName)
    const mainTarget =
      (parts[0] === 'apps' && parts[2] === 'src' && parts[3] === 'main') ||
      (appPackages.has(workspaceName) && /^(?:src\/)?main(?:\/|$)/.test(workspacePath ?? ''))
    const targetLayer =
      parts[0] === 'apps' && parts[2] === 'src'
        ? parts[3]
        : appPackages.has(workspaceName)
          ? /^(?:src\/)?([^/]+)/.exec(workspacePath ?? '')?.[1]
          : undefined
    const uiTarget = ['renderer', 'preload', 'client'].includes(targetLayer)
    const desktopAiIpc =
      specifier === '@nawa/electron-utils/desktop-ai-ipc' ||
      specifier === '@nawa/ai-search/desktop-ipc' ||
      /^packages\/(?:electron-utils\/src\/desktop-ai-ipc|ai-search\/src\/desktop-ipc)(?:\.ts)?$/.test(
        target,
      )
    const headlessReuse = cliEditorSources.get(fromPath)?.test(target)
    const violation = sharedPackage
      ? appTarget && !headlessReuse
      : layer === 'main'
        ? uiTarget
        : ['shared', 'application'].includes(layer)
          ? mainTarget ||
            uiTarget ||
            desktopAiIpc ||
            specifier === 'electron' ||
            /^react(?:-dom)?(?:\/|$)/.test(specifier)
          : mainTarget || desktopAiIpc
    if (!violation) return
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    violations.push(`${fromPath}:${line}: ${specifier}`)
  }

  function visit(node) {
    if (layer === 'application' && ts.isIdentifier(node) && browserGlobals.has(node.text)) {
      const parent = node.parent
      const property =
        (ts.isPropertyAssignment(parent) ||
          ts.isPropertySignature(parent) ||
          ts.isMethodDeclaration(parent)) &&
        parent.name === node
      const scopedProperty =
        ts.isPropertyAccessExpression(parent) &&
        parent.name === node &&
        !(ts.isIdentifier(parent.expression) && parent.expression.text === 'globalThis')
      if (!property && !scopedProperty) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        violations.push(`${fromPath}:${line}: browser global ${node.text}`)
      }
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
        check(node.moduleSpecifier.text, node)
      }
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length === 1 &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      check(node.arguments[0].text, node)
    }
    ts.forEachChild(node, visit)
  }

  visit(source)
}

if (violations.length) {
  console.error('Workspace dependency violations:')
  for (const violation of violations) console.error(`  ${violation}`)
  process.exitCode = 1
} else {
  console.log(
    `Workspace boundaries passed (${sourceFiles.length} package, host, application, and client source files).`,
  )
}
