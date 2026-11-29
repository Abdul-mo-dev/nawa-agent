import { expect, it } from 'vitest'
import { workbookOperationSchema } from '@nawa/xlsx-gateway/domain/workbook-dsl'
import { PIVOT_AGGREGATIONS, PIVOT_SHOW_DATA_AS } from '@nawa/xlsx-gateway/domain/pivot-value-modes'
import { GUIDE_CATALOG } from '../src/renderer/ai/guides'
import { WORKBOOK_TOOLS } from '../src/renderer/ai/tools'

for (const [name, guide] of Object.entries(GUIDE_CATALOG)) {
  it(`${name} JSON examples conform to the current workbook operation schema`, () => {
    for (const match of guide.content.matchAll(/```json\s*\n([\s\S]*?)```/g)) {
      const parsed: unknown = JSON.parse(match[1]!)
      const operations = Array.isArray(parsed) ? parsed : [parsed]
      for (const operation of operations) {
        const op = (operation as { op?: string }).op
        const variant = workbookOperationSchema.options.find(
          (option) => option.shape.op.value === op,
        )
        expect(variant, `Unknown operation in ${name}: ${op}`).toBeDefined()
        const result = variant!.strict().safeParse(operation)
        expect(
          result.success,
          result.success ? '' : `${name}: ${JSON.stringify(result.error.issues)}`,
        ).toBe(true)
      }
    }
  })
}

it('advertises every implemented pivot aggregation and display mode', () => {
  const guide = GUIDE_CATALOG.pivot!.content
  for (const mode of [...PIVOT_AGGREGATIONS, ...PIVOT_SHOW_DATA_AS])
    expect(guide).toContain(`"${mode}"`)
})

it('references existing workbook get/read tools rather than invented aliases', () => {
  const tools = new Set(WORKBOOK_TOOLS.map((tool) => tool.name))
  for (const guide of Object.values(GUIDE_CATALOG))
    for (const match of guide.content.matchAll(/\b(?:get|read)_[a-z_]+\b/g))
      expect(tools.has(match[0]), `Unknown reader: ${match[0]}`).toBe(true)
})
