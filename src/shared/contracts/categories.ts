import { z } from 'zod'
import { channel, color, icon, id, name, type ColorName, type IconName } from './define'

export type CategoryKind = 'income' | 'expense'

export interface CategoryDTO {
  id: number
  name: string
  kind: CategoryKind
  parentId: number | null
  isEssential: boolean
  color: ColorName
  icon: IconName
  sortOrder: number
  archived: boolean
  usageCount: number
}

export const categoryInput = z.object({
  name,
  kind: z.enum(['income', 'expense']),
  parentId: id.nullable(),
  isEssential: z.boolean(),
  color,
  icon,
})

export const categoriesContract = {
  'categories.list': channel<CategoryDTO[]>()(
    z.object({ includeArchived: z.boolean() }).optional(),
  ),
  'categories.create': channel<CategoryDTO>()(categoryInput),
  'categories.update': channel<CategoryDTO>()(categoryInput.omit({ kind: true }).extend({ id })),
  'categories.setArchived': channel<void>()(z.object({ id, archived: z.boolean() })),
  'categories.delete': channel<void>()(z.object({ id })),
} as const
