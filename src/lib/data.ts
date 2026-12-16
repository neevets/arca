import { useEffect, useState } from 'react'
import type { AccountDTO } from '@shared/contracts/accounts'
import type { CategoryDTO, CategoryKind } from '@shared/contracts/categories'
import { call } from './api'
import { useQuery } from './hooks'
import { useUi } from './store'

export function useAccounts(includeArchived = false) {
  return useQuery<AccountDTO[]>(`accounts:${includeArchived}`, () =>
    call('accounts.list', { includeArchived }),
  )
}

export function useCategories() {
  return useQuery<CategoryDTO[]>('categories', () => call('categories.list'))
}

export interface CategoryOption {
  id: number
  label: string
  category: CategoryDTO
  depth: 0 | 1
}

/** Active categories of one kind, sorted with their subcategories below. */
export function categoryOptions(
  all: CategoryDTO[] | undefined,
  kind: CategoryKind,
): CategoryOption[] {
  if (!all) return []
  const active = all.filter((c) => c.kind === kind && !c.archived)
  const parents = active.filter((c) => c.parentId === null)
  return parents.flatMap((p) => [
    { id: p.id, label: p.name, category: p, depth: 0 as const },
    ...active
      .filter((c) => c.parentId === p.id)
      .map((c) => ({ id: c.id, label: `${p.name} › ${c.name}`, category: c, depth: 1 as const })),
  ])
}

/** true when the effective theme is dark. */
export function useIsDark(): boolean {
  const theme = useUi((s) => s.theme)
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return theme === 'dark' || (theme === 'system' && systemDark)
}
