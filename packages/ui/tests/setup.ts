/// <reference types="vitest/jsdom" />

if (typeof jsdom !== 'undefined') {
  // Node 26 exposes storage globals even when they are unavailable. Vitest's
  // window aliases the Node global, so use the actual jsdom Window instead.
  // Install these independently of vi.stubGlobal so unstubAllGlobals does not
  // remove the test environment's storage between tests.
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: jsdom.window[name],
    })
  }
}
