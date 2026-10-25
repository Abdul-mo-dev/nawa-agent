import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nawaEnv } from '../src/index.mjs'

test('Nawa configuration preserves set, empty and absent values', () => {
  assert.equal(nawaEnv({ NAWA_LANG: 'ar' }, 'LANG'), 'ar')
  assert.equal(nawaEnv({ NAWA_LANG: '' }, 'LANG'), '')
  assert.equal(nawaEnv({}, 'LANG'), undefined)
})
