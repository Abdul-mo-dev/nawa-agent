import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { checkArtifactFormat } from '../src/main/general-agent/output-checks'
import type { CliRunner } from '../src/main/mcp/cli-runner'

const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships'
const contentTypes = 'http://schemas.openxmlformats.org/package/2006/content-types'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const workbook = `<workbook xmlns="${spreadsheet}" xmlns:r="${office}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
const worksheet = `<worksheet xmlns="${spreadsheet}"><sheetData/></worksheet>`
const document = `<w:document xmlns:w="${word}"><w:body><w:p/></w:body></w:document>`
const sheetRels = (target = 'worksheets/sheet1.xml', extra = '') =>
  `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/worksheet" Target="${target}"${extra}/></Relationships>`

async function inspect(kind: 'docx' | 'xlsx', changes: Record<string, string | null> = {}) {
  const main = kind === 'xlsx' ? 'xl/workbook.xml' : 'word/document.xml'
  const zip = new JSZip()
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${contentTypes}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/${main}" ContentType="application/vnd.openxmlformats-officedocument.${kind === 'xlsx' ? 'spreadsheetml.sheet' : 'wordprocessingml.document'}.main+xml"/>${kind === 'xlsx' ? '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' : ''}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="${main}"/></Relationships>`,
    [main]: kind === 'xlsx' ? workbook : document,
    ...(kind === 'xlsx'
      ? { 'xl/_rels/workbook.xml.rels': sheetRels(), 'xl/worksheets/sheet1.xml': worksheet }
      : {}),
  }
  for (const [path, content] of Object.entries({ ...parts, ...changes }))
    if (content !== null) zip.file(path, content)
  const bytes = await zip.generateAsync({ type: 'nodebuffer' })
  const cli: CliRunner = {
    run: vi.fn(async () => ({
      ok: true,
      code: 0,
      stdout: '',
      stderr: '',
      json: {
        status: 'ok' as const,
        command: 'check',
        summary: 'No findings',
        detail: { issues: [], counts: { error: 0, warning: 0, info: 0 } },
      },
    })),
  }
  const result = await checkArtifactFormat(
    `output.${kind}`,
    {
      bytes,
      fingerprint: createHash('sha256').update(bytes).digest('hex'),
      sourceStamp: 'fixture',
    },
    { cli },
  )
  return { result, cli }
}

describe('Office output package admission', () => {
  it('checks every declared presentation slide and rejects missing targets or incomplete audit coverage', async () => {
    const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main'
    const zip = new JSZip()
    zip.file(
      '[Content_Types].xml',
      `<Types xmlns="${contentTypes}"><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`,
    )
    zip.file(
      '_rels/.rels',
      `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    )
    zip.file(
      'ppt/presentation.xml',
      `<p:presentation xmlns:p="${presentation}" xmlns:r="${office}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    )
    zip.file(
      'ppt/_rels/presentation.xml.rels',
      `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/slide" Target="slides/slide1.xml"/></Relationships>`,
    )
    zip.file(
      'ppt/slides/slide1.xml',
      `<p:sld xmlns:p="${presentation}"><p:cSld><p:spTree/></p:cSld></p:sld>`,
    )
    const report = {
      issues: [],
      counts: { error: 0, warning: 0 },
      slides: [{ slide: 0, id: 's1', issues: [] }],
    }
    const cli: CliRunner = {
      run: vi.fn(async () => ({
        ok: true,
        code: 0,
        stdout: '',
        stderr: '',
        json: { status: 'ok' as const, command: 'slides audit', summary: 'Audit', detail: report },
      })),
    }
    const check = async () => {
      const bytes = await zip.generateAsync({ type: 'nodebuffer' })
      return checkArtifactFormat(
        'output.pptx',
        {
          bytes,
          fingerprint: createHash('sha256').update(bytes).digest('hex'),
          sourceStamp: 'fixture',
        },
        { cli },
      )
    }
    expect(await check()).toMatchObject({ status: 'passed', kind: 'pptx' })
    expect(cli.run).toHaveBeenCalledWith(
      expect.arrayContaining(['slides', 'audit']),
      expect.anything(),
    )
    report.slides = []
    expect(await check()).toMatchObject({ status: 'not-checked' })
    zip.remove('ppt/slides/slide1.xml')
    expect(await check()).toMatchObject({ status: 'failed' })
    expect(cli.run).toHaveBeenCalledTimes(2)
  })
  it.each(['xlsx', 'docx'] as const)(
    'checks a valid %s package after structural admission',
    async (kind) => {
      const { result, cli } = await inspect(kind)
      expect(result?.status).toBe('passed')
      expect(cli.run).toHaveBeenCalledOnce()
    },
  )

  it.each([
    [
      'missing sheet relationship',
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="${relationships}"/>`,
    ],
    [
      'dangling worksheet target',
      'xl/_rels/workbook.xml.rels',
      sheetRels('worksheets/missing.xml'),
    ],
    [
      'external sheet relationship',
      'xl/_rels/workbook.xml.rels',
      sheetRels('https://example.com/sheet.xml', ' TargetMode="External"'),
    ],
    ['escaping sheet relationship', 'xl/_rels/workbook.xml.rels', sheetRels('../../outside.xml')],
    [
      'duplicate relationship ID',
      'xl/_rels/workbook.xml.rels',
      sheetRels().replace(
        '</Relationships>',
        `<Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
    ],
    [
      'malformed relationships',
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="${relationships}"><Relationship></Relationships>`,
    ],
    ['non-XML workbook', 'xl/workbook.xml', 'not XML'],
    ['wrong workbook root', 'xl/workbook.xml', worksheet],
    ['unbound workbook prefix', 'xl/workbook.xml', workbook.replace(` xmlns:r="${office}"`, '')],
    ['multiple workbook roots', 'xl/workbook.xml', workbook + workbook],
    ['missing worksheet', 'xl/worksheets/sheet1.xml', null],
    ['non-XML worksheet', 'xl/worksheets/sheet1.xml', 'not XML'],
    ['wrong worksheet root', 'xl/worksheets/sheet1.xml', workbook],
    [
      'malformed worksheet',
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${spreadsheet}"><sheetData></worksheet>`,
    ],
    [
      'wrong sheetData namespace',
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${spreadsheet}"><sheetData xmlns="urn:wrong"/></worksheet>`,
    ],
    [
      'unknown entity',
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${spreadsheet}"><sheetData>&unknown;</sheetData></worksheet>`,
    ],
    [
      'invalid character reference',
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${spreadsheet}"><sheetData>&#0;</sheetData></worksheet>`,
    ],
    ['DTD', 'xl/worksheets/sheet1.xml', `<!DOCTYPE worksheet>${worksheet}`],
    [
      'entity declaration',
      'xl/worksheets/sheet1.xml',
      `<!DOCTYPE worksheet [<!ENTITY payload "data">]>${worksheet}`,
    ],
    ['invalid package content types', '[Content_Types].xml', '<Types/>'],
    ['invalid package relationship', '_rels/.rels', `<Relationships xmlns="${relationships}"/>`],
  ] as const)(
    'refuses %s before an empty checker report can pass',
    async (_name, path, content) => {
      const { result, cli } = await inspect('xlsx', { [path]: content })
      expect(result?.status).toBe('failed')
      expect(cli.run).not.toHaveBeenCalled()
    },
  )

  it.each([
    [
      'namespace-prefixed workbook',
      'xl/workbook.xml',
      `<x:workbook xmlns:x="${spreadsheet}" xmlns:r="${office}"><x:sheets><x:sheet name="Data" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`,
    ],
    [
      'namespace-prefixed worksheet',
      'xl/worksheets/sheet1.xml',
      `<x:worksheet xmlns:x="${spreadsheet}"><x:sheetData><x:row r="1"><x:c r="A1" t="e"><x:f>1/0</x:f><x:v>#DIV/0!</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
    ],
    [
      'single-quoted cell address',
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${spreadsheet}"><sheetData><row r="1"><c r='A1' t="e"><f>1/0</f><v>#DIV/0!</v></c></row></sheetData></worksheet>`,
    ],
    [
      'spaces around cell attribute equals',
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${spreadsheet}"><sheetData><row r="1"><c r = "A1" t="e"><f>1/0</f><v>#DIV/0!</v></c></row></sheetData></worksheet>`,
    ],
    [
      'non-self-closing relationship',
      'xl/_rels/workbook.xml.rels',
      sheetRels().replace('/></Relationships>', '></Relationship></Relationships>'),
    ],
    [
      'normalized target not supported by CLI',
      'xl/_rels/workbook.xml.rels',
      sheetRels('worksheets/../worksheets/sheet1.xml'),
    ],
  ] as const)('keeps %s explicitly not checked', async (_name, path, content) => {
    const { result, cli } = await inspect('xlsx', { [path]: content })
    expect(result?.status).toBe('not-checked')
    expect(result?.details?.[0]).toContain('checker')
    expect(cli.run).not.toHaveBeenCalled()
  })

  it.each([
    ['plain text', 'not XML'],
    ['malformed XML', `<w:document xmlns:w="${word}"><w:body></w:document>`],
    ['wrong root', `<w:other xmlns:w="${word}"><w:body/></w:other>`],
    ['no body', `<w:document xmlns:w="${word}"><w:p/></w:document>`],
    [
      'wrong body namespace',
      `<w:document xmlns:w="${word}"><body xmlns="urn:wrong"/></w:document>`,
    ],
    ['multiple bodies', `<w:document xmlns:w="${word}"><w:body/><w:body/></w:document>`],
    ['DTD', `<!DOCTYPE document>${document}`],
  ])('refuses a DOCX main part with %s', async (_name, xml) => {
    const { result, cli } = await inspect('docx', { 'word/document.xml': xml })
    expect(result?.status).toBe('failed')
    expect(cli.run).not.toHaveBeenCalled()
  })

  it('does not claim a namespace alias ignored by the DOCX body scanner was checked', async () => {
    const { result, cli } = await inspect('docx', {
      'word/document.xml': document.replaceAll('w:', 'x:').replace('xmlns:w=', 'xmlns:x='),
    })
    expect(result?.status).toBe('not-checked')
    expect(cli.run).not.toHaveBeenCalled()
  })

  it('keeps a worksheet count over the checking budget explicitly not checked', async () => {
    const sheets = Array.from(
      { length: 257 },
      (_, index) => `<sheet name="Sheet${index}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    ).join('')
    const { result, cli } = await inspect('xlsx', {
      'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${office}"><sheets>${sheets}</sheets></workbook>`,
    })
    expect(result?.status).toBe('not-checked')
    expect(result?.details?.[0]).toContain('256-worksheet')
    expect(cli.run).not.toHaveBeenCalled()
  })

  it('keeps XML nesting over the checking budget explicitly not checked', async () => {
    const { result, cli } = await inspect('xlsx', {
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="${spreadsheet}"><sheetData>${'<node>'.repeat(128)}${'</node>'.repeat(128)}</sheetData></worksheet>`,
    })
    expect(result?.status).toBe('not-checked')
    expect(result?.details?.[0]).toContain('nesting limit')
    expect(cli.run).not.toHaveBeenCalled()
  })
})
