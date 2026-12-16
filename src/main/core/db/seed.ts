import type { IconName, ColorName } from '@shared/contracts/define'
import { eq } from 'drizzle-orm'
import type { Ctx } from '../context'
import { categories } from './schema'

interface SeedCategory {
  key?: string
  name: string
  icon: IconName
  color: ColorName
  essential?: boolean
  children?: string[]
}

/** Claves estables para enlazar categorías desde el onboarding y los informes. */
export const EXPENSE_SEED: SeedCategory[] = [
  {
    key: 'housing',
    name: 'Vivienda',
    icon: 'home',
    color: 'blue',
    essential: true,
    children: ['Alquiler o hipoteca', 'Comunidad', 'Reparaciones'],
  },
  {
    key: 'utilities',
    name: 'Suministros',
    icon: 'zap',
    color: 'amber',
    essential: true,
    children: ['Electricidad', 'Agua', 'Gas', 'Internet y teléfono'],
  },
  {
    key: 'food',
    name: 'Alimentación',
    icon: 'shopping-cart',
    color: 'emerald',
    essential: true,
    children: ['Supermercado', 'Mercado'],
  },
  {
    key: 'transport',
    name: 'Transporte',
    icon: 'car',
    color: 'sky',
    essential: true,
    children: ['Combustible', 'Transporte público', 'Mantenimiento del coche'],
  },
  {
    key: 'health',
    name: 'Salud',
    icon: 'heart-pulse',
    color: 'red',
    essential: true,
    children: ['Farmacia', 'Médico y dentista'],
  },
  { key: 'insurance', name: 'Seguros', icon: 'shield', color: 'indigo', essential: true },
  { key: 'debts', name: 'Préstamos y deudas', icon: 'landmark', color: 'slate', essential: true },
  {
    name: 'Restaurantes y ocio',
    icon: 'utensils',
    color: 'orange',
    children: ['Restaurantes y cafeterías', 'Ocio y cultura', 'Viajes'],
  },
  {
    name: 'Compras',
    icon: 'shirt',
    color: 'pink',
    children: ['Ropa y calzado', 'Hogar', 'Tecnología'],
  },
  { key: 'subscriptions', name: 'Suscripciones', icon: 'film', color: 'violet' },
  { name: 'Cuidado personal', icon: 'sparkles', color: 'teal' },
  { name: 'Educación', icon: 'graduation-cap', color: 'lime' },
  { name: 'Regalos y donaciones', icon: 'gift', color: 'pink' },
  { name: 'Mascotas', icon: 'dog', color: 'amber' },
  { name: 'Otros gastos', icon: 'tag', color: 'slate' },
]

export const INCOME_SEED: SeedCategory[] = [
  { key: 'salary', name: 'Nómina', icon: 'briefcase', color: 'emerald' },
  { name: 'Pensión', icon: 'banknote', color: 'teal' },
  { name: 'Ingresos extra', icon: 'sparkles', color: 'lime' },
  { name: 'Intereses y rendimientos', icon: 'piggy-bank', color: 'sky' },
  { name: 'Otros ingresos', icon: 'tag', color: 'slate' },
]

/** Inserta las categorías predeterminadas y devuelve el id de cada clave. */
export function seedCategories(ctx: Ctx): Map<string, number> {
  const keys = new Map<string, number>()
  ctx.tx(() => {
    const insert = (kind: 'income' | 'expense', list: SeedCategory[]) => {
      list.forEach((c, i) => {
        const row = ctx.db
          .insert(categories)
          .values({
            name: c.name,
            kind,
            icon: c.icon,
            color: c.color,
            isEssential: c.essential ?? false,
            sortOrder: i,
            systemKey: c.key ?? null,
          })
          .returning({ id: categories.id })
          .get()
        if (c.key) keys.set(c.key, row.id)
        c.children?.forEach((child, j) => {
          ctx.db
            .insert(categories)
            .values({
              name: child,
              kind,
              icon: c.icon,
              color: c.color,
              isEssential: c.essential ?? false,
              parentId: row.id,
              sortOrder: j,
            })
            .run()
        })
      })
    }
    insert('expense', EXPENSE_SEED)
    insert('income', INCOME_SEED)
  })
  return keys
}

export function categoryIdByKey(ctx: Ctx, key: string): number | null {
  const row = ctx.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.systemKey, key))
    .get()
  return row?.id ?? null
}
