import { useId } from 'react'
import type { PatternStyle } from '../../../shared/appearance-preferences'

const PETAL_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]

/** Small native vector tiles are shared by settings thumbnails and live surfaces. */
export function PatternArtwork({
  pattern,
  className = '',
}: {
  pattern: Exclude<PatternStyle, 'none'>
  className?: string
}) {
  const tileId = `nawa-ornament-${useId().replace(/:/g, '')}`
  return (
    <svg
      className={`nawa-pattern-artwork ${className}`.trim()}
      viewBox="0 0 360 360"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern id={tileId} width="120" height="120" patternUnits="userSpaceOnUse">
          <g stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" strokeLinecap="round">
            {pattern === 'arabesque' && (
              <>
                <path d="M60 12 74 26 94 26 94 46 108 60 94 74 94 94 74 94 60 108 46 94 26 94 26 74 12 60 26 46 26 26 46 26Z" />
                <path d="M60 28 70 42 87 37 82 54 96 60 82 66 87 83 70 78 60 92 50 78 33 83 38 66 24 60 38 54 33 37 50 42Z" />
                <path d="m60 42 18 18-18 18-18-18Z M47 47h26v26H47Z" />
                <path d="M0 0 26 26M120 0 94 26M120 120 94 94M0 120 26 94M60 0v12M120 60h-12M60 120v-12M0 60h12" />
                <path d="m0 42 18 18L0 78m120-36-18 18 18 18M42 0l18 18L78 0M42 120l18-18 18 18" />
              </>
            )}
            {pattern === 'floral' && (
              <>
                {PETAL_ANGLES.map((angle) => (
                  <path
                    key={angle}
                    transform={`rotate(${angle} 60 60)`}
                    d="M60 54C46 42 48 23 60 12c12 11 14 30 0 42Zm0-8V25"
                  />
                ))}
                <circle cx="60" cy="60" r="6" />
                <path d="M0 0C17 0 18 18 30 30M120 0c-17 0-18 18-30 30M0 120c17 0 18-18 30-30M120 120c-17 0-18-18-30-30" />
                <path d="M0 60c17-14 27-14 37 0-10 14-20 14-37 0Zm120 0c-17-14-27-14-37 0 10 14 20 14 37 0Z" />
              </>
            )}
            {pattern === 'lattice' && (
              <>
                <path d="M60 0 120 60 60 120 0 60Z M60 20l40 40-40 40-40-40Z" />
                <path d="M0 0h30L0 30m90-30h30v30m0 60v30H90m-60 0H0V90" />
                <path d="M60 40 80 60 60 80 40 60Z" />
              </>
            )}
          </g>
        </pattern>
      </defs>
      <rect width="360" height="360" fill={`url(#${tileId})`} />
    </svg>
  )
}
