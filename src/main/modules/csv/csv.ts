import Papa from 'papaparse'
import type { CsvField } from '@shared/contracts/files'
import { isISODate, makeDate } from '@shared/dates'

/**
 * Escapa una celda. Las celdas de texto que empiezan por = + - @ se prefijan con un
 * apóstrofo para evitar inyección de fórmulas al abrir el CSV en una hoja de cálculo.
 */
export function escapeCell(value: string, isText = true): string {
  let v = value
  if (isText && /^[=+\-@\t\r]/.test(v)) v = `'${v}`
  if (/[";\n\r]/.test(v)) v = `"${v.replace(/"/g, '""')}"`
  return v
}

/** CSV con «;» (Excel en español) y BOM UTF-8 para que se lean bien las tildes. */
export function toCsv(rows: string[][], numericColumns: number[] = []): string {
  const numeric = new Set(numericColumns)
  const body = rows
    .map((row, r) => row.map((cell, c) => escapeCell(cell, r === 0 || !numeric.has(c))).join(';'))
    .join('\r\n')
  return `\uFEFF${body}\r\n`
}

export interface ParsedCsv {
  rows: string[][]
  delimiter: string
}

export function parseCsv(text: string): ParsedCsv {
  const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), {
    skipEmptyLines: 'greedy',
    delimitersToGuess: [';', ',', '\t', '|'],
  })
  return { rows: result.data.map((r) => r.map((c) => c.trim())), delimiter: result.meta.delimiter }
}

const HEADER_HINTS: Record<CsvField, RegExp> = {
  date: /^(fecha|f\.?\s*valor|fecha\s*(operaci[oó]n|valor)|date)/i,
  description: /(concepto|descripci[oó]n|description|detalle|movimiento)/i,
  amount: /^(importe|cantidad|amount|monto|valor)$/i,
  income: /(ingreso|haber|abono|cr[eé]dito|income)/i,
  expense: /(gasto|cargo|debe|d[eé]bito|expense)/i,
  category: /(categor[ií]a|category)/i,
  notes: /(notas?|observaciones|notes?|comentario)/i,
}

export function suggestMapping(headers: string[]): Partial<Record<CsvField, number>> {
  const mapping: Partial<Record<CsvField, number>> = {}
  const used = new Set<number>()
  for (const field of Object.keys(HEADER_HINTS) as CsvField[]) {
    const idx = headers.findIndex((h, i) => !used.has(i) && HEADER_HINTS[field].test(h))
    if (idx >= 0) {
      mapping[field] = idx
      used.add(idx)
    }
  }
  if (mapping.amount !== undefined) {
    delete mapping.income
    delete mapping.expense
  }
  return mapping
}

export type DateFormat = 'dmy' | 'ymd' | 'mdy'

export function suggestDateFormat(samples: string[]): DateFormat {
  if (samples.some((s) => /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(s))) return 'ymd'
  for (const s of samples) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(s)
    if (m && Number(m[2]) > 12) return 'mdy'
  }
  return 'dmy'
}

/** Convierte una fecha de banco a ISO. Admite separadores / - . y años de 2 dígitos. */
export function parseDate(value: string, format: DateFormat): string | null {
  const parts = value.trim().split(/[\sT]/)[0]?.split(/[-/.]/) ?? []
  if (parts.length !== 3) return null
  const [a, b, c] = parts.map(Number) as [number, number, number]
  if ([a, b, c].some((n) => !Number.isInteger(n))) return null
  let y: number, m: number, d: number
  if (format === 'ymd') [y, m, d] = [a, b, c]
  else if (format === 'dmy') [d, m, y] = [a, b, c]
  else [m, d, y] = [a, b, c]
  if (y < 100) y += 2000
  const iso = makeDate(y, m, d)
  return isISODate(iso) ? iso : null
}
