/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { initialChatMode, rememberChatMode } from '../src/renderer/src/explorer/chat-mode'
import { initialDestination } from '../src/renderer/src/navigation/ShellNavigation'

let previous: typeof window.nawaGeneralAgent
beforeEach(() => {
  localStorage.clear()
  previous = window.nawaGeneralAgent
  Object.assign(window, { nawaGeneralAgent: {} })
})
afterEach(() => {
  Object.assign(window, { nawaGeneralAgent: previous })
  localStorage.clear()
})

it('reopens a legacy general-agent selection in the common workspace destination', () => {
  localStorage.setItem('nawa.shell.destination.v1', 'agent')
  expect(initialDestination()).toBe('files')
  expect(initialChatMode()).toBe('agent')
})

it('retains the explicit composer mode independently of shell navigation', () => {
  localStorage.setItem('nawa.shell.destination.v1', 'agent')
  rememberChatMode('workspace')
  expect(initialChatMode()).toBe('workspace')
  rememberChatMode('agent')
  localStorage.setItem('nawa.shell.destination.v1', 'search')
  expect(initialDestination()).toBe('search')
  expect(initialChatMode()).toBe('agent')
})

it('keeps workspace chat available when the host has no general-agent bridge', () => {
  rememberChatMode('agent')
  Object.assign(window, { nawaGeneralAgent: undefined })
  expect(initialChatMode()).toBe('workspace')
})
