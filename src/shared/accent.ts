/**
 * The secondary color is the user's choice. From any base color this module derives the
 * three shades the interface needs, adjusting only lightness (in OKLCH, so the hue stays
 * the same) until each one meets its WCAG contrast target against the page:
 * - `soft`: pastel background for highlighted items (no contrast target, it is a fill);
 * - `mark`: bars and chart marks, at least 3:1;
 * - `ink`: text such as income amounts, at least 4.5:1.
 */

export interface AccentPreset {
  id: string
  label: string
  hex: string
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'rosa', label: 'Rosa', hex: '#f4a6c1' },
  { id: 'lavanda', label: 'Lavanda', hex: '#b9a8f2' },
  { id: 'azul', label: 'Azul', hex: '#8fb3f0' },
  { id: 'turquesa', label: 'Turquesa', hex: '#7fcfc4' },
  { id: 'salvia', label: 'Salvia', hex: '#a9c8a0' },
  { id: 'arena', label: 'Arena', hex: '#dcc29a' },
]

export const DEFAULT_ACCENT = ACCENT_PRESETS[0]!.hex

/** Page backgrounds the shades are measured against (see styles.css). */
const SURFACE = { light: '#ffffff', dark: '#131316' }

export interface AccentShades {
  soft: string
  mark: string
  ink: string
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value)
}

export function deriveAccent(baseHex: string, dark: boolean): AccentShades {
  const base = hexToOklch(isHexColor(baseHex) ? baseHex : DEFAULT_ACCENT)
  const surface = dark ? SURFACE.dark : SURFACE.light
  // Fills keep the hue with little chroma: a pastel in light mode, a deep tint in dark mode.
  const soft = oklchToHex({
    l: dark ? 0.3 : 0.94,
    c: base.c < 0.02 ? 0 : Math.min(base.c, dark ? 0.06 : 0.05),
    h: base.h,
  })
  // A grey stays grey; any other color gets enough chroma to read as that hue.
  const c = base.c < 0.02 ? 0 : Math.max(base.c, 0.06)
  return {
    soft,
    mark: withContrast({ ...base, c }, surface, 3, dark),
    ink: withContrast({ ...base, c }, surface, 4.5, dark),
  }
}

/** Moves lightness away from the surface until the contrast target is met. */
function withContrast(color: Oklch, surface: string, target: number, dark: boolean): string {
  let l = color.l
  for (let i = 0; i < 100; i++) {
    const hex = oklchToHex({ ...color, l })
    if (contrast(hex, surface) >= target) return hex
    l = dark ? Math.min(1, l + 0.01) : Math.max(0, l - 0.01)
  }
  return dark ? '#ffffff' : '#000000'
}

/** WCAG 2 contrast ratio between two colors. */
export function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

interface Oklch {
  l: number
  c: number
  h: number
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number]
}

function toLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function fromLinear(v: number): number {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
}

function hexToOklch(hex: string): Oklch {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as [number, number, number]
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  return { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) }
}

function oklchToLinearRgb({ l, c, h }: Oklch): [number, number, number] {
  const A = c * Math.cos(h)
  const B = c * Math.sin(h)
  const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
}

/** Converts to sRGB, lowering chroma until the color fits in the gamut. */
function oklchToHex(color: Oklch): string {
  let c = color.c
  let rgb = oklchToLinearRgb({ ...color, c })
  while (rgb.some((v) => v < -1e-4 || v > 1 + 1e-4) && c > 0) {
    c = Math.max(0, c - 0.002)
    rgb = oklchToLinearRgb({ ...color, c })
  }
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(fromLinear(Math.min(1, Math.max(0, v))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
