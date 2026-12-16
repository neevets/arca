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

/** Identity colors (categories and accounts): always shown with the name. */
export const COLOR_HEX: Record<ColorName, { light: string; dark: string }> = {
  slate: { light: '#667085', dark: '#98a2b3' },
  red: { light: '#d9463e', dark: '#f4847c' },
  orange: { light: '#dd6b20', dark: '#f39a5b' },
  amber: { light: '#c27f0e', dark: '#eab54f' },
  lime: { light: '#5f9420', dark: '#9ccd5a' },
  emerald: { light: '#0e9f6e', dark: '#3ccb95' },
  teal: { light: '#0f8f8a', dark: '#3cc6be' },
  sky: { light: '#1c87c9', dark: '#5ab8ee' },
  blue: { light: '#3366e0', dark: '#7ea2f7' },
  indigo: { light: '#4a5be0', dark: '#8b98f7' },
  violet: { light: '#7c4ddb', dark: '#ad8ef2' },
  pink: { light: '#d0457f', dark: '#ef86b2' },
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
        backgroundColor: `color-mix(in srgb, light-dark(${hex.light}, ${hex.dark}) 12%, transparent)`,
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
