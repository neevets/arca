import { z } from 'zod'
import { isISODate, isISOMonth } from '../dates'
import { MAX_ABS_CENTS } from '../money'

/** An IPC channel: input schema (for types; the engine validates it again) and output type (TS only). */
export interface ChannelDef<I extends z.ZodType, O> {
  input: I
  /** Type marker; never has a value at runtime. */
  output?: O
}

export const channel =
  <O>() =>
  <I extends z.ZodType>(input: I): ChannelDef<I, O> => ({ input })

export const noInput = z.undefined()

export const id = z.number().int().positive()
export const cents = z.number().int().min(-MAX_ABS_CENTS).max(MAX_ABS_CENTS)
export const positiveCents = z
  .number()
  .int()
  .positive('El importe debe ser mayor que cero.')
  .max(MAX_ABS_CENTS)
export const nonNegativeCents = z.number().int().min(0).max(MAX_ABS_CENTS)
export const isoDate = z.string().refine(isISODate, 'Fecha no válida.')
export const isoMonth = z.string().refine(isISOMonth, 'Mes no válido.')
export const name = z
  .string()
  .trim()
  .min(1, 'El nombre es obligatorio.')
  .max(60, 'El nombre es demasiado largo.')
export const description = z.string().trim().max(200, 'La descripción es demasiado larga.')
export const notes = z.string().trim().max(2000, 'Las notas son demasiado largas.').nullable()

export const COLORS = [
  'slate',
  'red',
  'orange',
  'amber',
  'lime',
  'emerald',
  'teal',
  'sky',
  'blue',
  'indigo',
  'violet',
  'pink',
] as const
export const color = z.enum(COLORS)
export type ColorName = (typeof COLORS)[number]

export const ICONS = [
  'tag',
  'home',
  'zap',
  'droplet',
  'flame',
  'wifi',
  'phone',
  'shopping-cart',
  'utensils',
  'coffee',
  'car',
  'bus',
  'fuel',
  'heart-pulse',
  'shield',
  'shirt',
  'film',
  'plane',
  'gift',
  'graduation-cap',
  'baby',
  'dog',
  'dumbbell',
  'book',
  'receipt',
  'briefcase',
  'banknote',
  'piggy-bank',
  'landmark',
  'wrench',
  'sparkles',
] as const
export const icon = z.enum(ICONS)
export type IconName = (typeof ICONS)[number]
