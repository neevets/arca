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

/** Category icon on a neutral tile: categories are told apart by icon and name, not color. */
export function CategoryIcon({
  icon,
  size = 'md',
}: {
  icon: IconName | null
  color?: ColorName | null
  size?: 'sm' | 'md'
}) {
  const Icon = ICON_COMPONENTS[icon ?? 'tag']
  return (
    <span
      aria-hidden
      className={cn(
        'bg-surface-muted text-foreground/75 flex shrink-0 items-center justify-center rounded-lg',
        size === 'md' ? 'size-9' : 'size-7',
      )}
    >
      <Icon className={size === 'md' ? 'size-[18px]' : 'size-4'} strokeWidth={1.75} />
    </span>
  )
}
