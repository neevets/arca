import { describe, expect, it } from 'vitest'
import { ACCENT_PRESETS, contrast, deriveAccent, isHexColor } from '../../src/shared/accent'

const SURFACES = { light: '#ffffff', dark: '#131316' }

describe('accent color', () => {
  const bases = [
    ...ACCENT_PRESETS.map((p) => p.hex),
    '#ff0000',
    '#ffff00',
    '#000080',
    '#ffffff',
    '#000000',
  ]

  it.each(bases)('derives readable shades from %s in light and dark mode', (hex) => {
    for (const mode of ['light', 'dark'] as const) {
      const shades = deriveAccent(hex, mode === 'dark')
      for (const v of Object.values(shades)) expect(isHexColor(v)).toBe(true)
      // Bars and chart marks: 3:1. Text: 4.5:1 (WCAG AA).
      expect(contrast(shades.mark, SURFACES[mode])).toBeGreaterThanOrEqual(3)
      expect(contrast(shades.ink, SURFACES[mode])).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the default pastel pink as a pink fill', () => {
    expect(deriveAccent(ACCENT_PRESETS[0]!.hex, false).soft).toBe('#fee3eb')
  })

  it('falls back to the default for invalid values', () => {
    expect(deriveAccent('rosa', false)).toEqual(deriveAccent(ACCENT_PRESETS[0]!.hex, false))
  })
})
