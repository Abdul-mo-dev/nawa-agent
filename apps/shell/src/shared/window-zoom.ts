export const WINDOW_ZOOM_STEPS = [70, 80, 90, 100, 110, 125, 150, 175, 200] as const
export type WindowZoomPercent = (typeof WINDOW_ZOOM_STEPS)[number]

export function validWindowZoom(value: unknown): value is WindowZoomPercent {
  return WINDOW_ZOOM_STEPS.some((step) => step === value)
}

export function changeWindowZoom(current: WindowZoomPercent, direction: -1 | 0 | 1) {
  if (direction === 0) return 100
  return WINDOW_ZOOM_STEPS[WINDOW_ZOOM_STEPS.indexOf(current) + direction] ?? current
}
