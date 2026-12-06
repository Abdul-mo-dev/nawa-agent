/** Keep model selectors and per-task capabilities in sync with the same settings events. */
export function subscribeModelSettingsRefresh(refresh: () => void): () => void {
  window.addEventListener('focus', refresh)
  window.addEventListener('nawa:models-changed', refresh)
  return () => {
    window.removeEventListener('focus', refresh)
    window.removeEventListener('nawa:models-changed', refresh)
  }
}
