import {
  Baby,
  Banknote,
  Book,
  Briefcase,
  Bus,
  Car,
  Coffee,
  Dog,
  Droplet,
  Dumbbell,
  Film,
  Flame,
  Fuel,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  PiggyBank,
  Phone,
  Plane,
  Receipt,
  Shield,
  Shirt,
  ShoppingCart,
  Sparkles,
  Tag,
  Utensils,
  Wifi,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { ColorName, IconName } from '@shared/contracts/define'
import { cn } from '@/lib/utils'

export const ICON_COMPONENTS: Record<IconName, LucideIcon> = {
  tag: Tag,
  home: Home,
  zap: Zap,
  droplet: Droplet,
  flame: Flame,
  wifi: Wifi,
  phone: Phone,
  'shopping-cart': ShoppingCart,
  utensils: Utensils,
  coffee: Coffee,
  car: Car,
  bus: Bus,
  fuel: Fuel,
  'heart-pulse': HeartPulse,
  shield: Shield,
  shirt: Shirt,
  film: Film,
  plane: Plane,
  gift: Gift,
  'graduation-cap': GraduationCap,
  baby: Baby,
  dog: Dog,
  dumbbell: Dumbbell,
  book: Book,
  receipt: Receipt,
  briefcase: Briefcase,
  banknote: Banknote,
  'piggy-bank': PiggyBank,
  landmark: Landmark,
  wrench: Wrench,
  sparkles: Sparkles,
}

/** Colores de identidad (categorías y cuentas): siempre acompañados del nombre. */
export const COLOR_HEX: Record<ColorName, { light: string; dark: string }> = {
  slate: { light: '#64748b', dark: '#94a3b8' },
  red: { light: '#dc4b47', dark: '#f07b77' },
  orange: { light: '#e2752f', dark: '#f0965c' },
  amber: { light: '#c98a0b', dark: '#e8b04a' },
  lime: { light: '#6f9a1d', dark: '#9cc64a' },
  emerald: { light: '#1d8a62', dark: '#3fbf8f' },
  teal: { light: '#14857f', dark: '#3cc0b8' },
  sky: { light: '#1f86c2', dark: '#5bb6ea' },
  blue: { light: '#3b6fd8', dark: '#7aa2f2' },
  indigo: { light: '#5b5bd6', dark: '#8f8ff0' },
  violet: { light: '#8250c8', dark: '#b28cec' },
  pink: { light: '#cc4a86', dark: '#ec84b5' },
}

export function colorVar(color: ColorName | null | undefined, dark: boolean): string {
  const c = COLOR_HEX[color ?? 'slate']
  return dark ? c.dark : c.light
}

export function CategoryIcon({
  icon,
  color,
  size = 'md',
}: {
  icon: IconName | null
  color: ColorName | null
  size?: 'sm' | 'md'
}) {
  const Icon = ICON_COMPONENTS[icon ?? 'tag']
  const hex = COLOR_HEX[color ?? 'slate']
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-lg',
        size === 'md' ? 'size-9' : 'size-7',
      )}
      style={{
        backgroundColor: `color-mix(in srgb, ${hex.light} 14%, transparent)`,
        color: `light-dark(${hex.light}, ${hex.dark})`,
      }}
    >
      <Icon className={size === 'md' ? 'size-[18px]' : 'size-4'} />
    </span>
  )
}

export function ColorDot({ color }: { color: ColorName | null }) {
  const hex = COLOR_HEX[color ?? 'slate']
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: `light-dark(${hex.light}, ${hex.dark})` }}
    />
  )
}
