import type { z } from 'zod'
import type { CategoryDTO, categoryInput } from '@shared/contracts/categories'
import type { Ctx } from '../../core/context'
import { businessRule, notFound } from '../../core/errors'
import type { CategoriesRepository } from './repository'

export class CategoriesService {
  constructor(
    private readonly ctx: Ctx,
    private readonly repo: CategoriesRepository,
  ) {}

  list(includeArchived = false): CategoryDTO[] {
    return this.repo.list(includeArchived)
  }

  get(id: number): CategoryDTO {
    const c = this.repo.find(id)
    if (!c) throw notFound('la categoría')
    return c
  }

  /** Comprueba que la categoría existe, está activa y es del tipo correcto. */
  requireUsable(id: number, kind: 'income' | 'expense'): CategoryDTO {
    const c = this.get(id)
    if (c.archived) throw businessRule(`La categoría «${c.name}» está archivada.`)
    if (c.kind !== kind) {
      throw businessRule(
        kind === 'expense'
          ? `«${c.name}» es una categoría de ingresos.`
          : `«${c.name}» es una categoría de gastos.`,
      )
    }
    return c
  }

  /** Id de la categoría y de todas sus subcategorías. */
  withChildren(id: number): number[] {
    return [id, ...this.repo.childIds(id)]
  }

  /** Categoría de nivel superior (para agrupar presupuestos). */
  topLevelOf(id: number): number {
    const c = this.get(id)
    return c.parentId ?? c.id
  }

  create(input: z.infer<typeof categoryInput>): CategoryDTO {
    this.validateParent(input.parentId, input.kind, null)
    const id = this.repo.insert({ ...input, isEssential: this.essentialFor(input), sortOrder: 999 })
    return this.get(id)
  }

  update(id: number, input: Omit<z.infer<typeof categoryInput>, 'kind'>): CategoryDTO {
    const current = this.get(id)
    this.validateParent(input.parentId, current.kind, id)
    if (input.parentId !== null && this.repo.childIds(id).length > 0) {
      throw businessRule('Una categoría con subcategorías no puede ser a su vez subcategoría.')
    }
    this.ctx.tx(() => {
      this.repo.update(id, { ...input, isEssential: this.essentialFor(input) })
      // Las subcategorías heredan el carácter esencial de su categoría.
      if (input.parentId === null) this.repo.updateChildren(id, { isEssential: input.isEssential })
    })
    return this.get(id)
  }

  setArchived(id: number, archived: boolean): void {
    this.get(id)
    this.ctx.tx(() => {
      const archivedAt = archived ? new Date().toISOString() : null
      this.repo.update(id, { archivedAt })
      if (archived) this.repo.updateChildren(id, { archivedAt })
    })
  }

  delete(id: number): void {
    const c = this.get(id)
    if (c.usageCount > 0) {
      throw businessRule(
        'Esta categoría tiene movimientos. Puedes archivarla para que no aparezca al registrar gastos.',
      )
    }
    if (this.repo.childIds(id).length > 0) {
      throw businessRule('Borra o mueve primero sus subcategorías.')
    }
    this.repo.delete(id)
  }

  /** Una subcategoría es esencial si lo es su categoría principal. */
  private essentialFor(input: { parentId: number | null; isEssential: boolean }): boolean {
    return input.parentId === null ? input.isEssential : this.get(input.parentId).isEssential
  }

  private validateParent(
    parentId: number | null,
    kind: 'income' | 'expense',
    selfId: number | null,
  ): void {
    if (parentId === null) return
    if (parentId === selfId)
      throw businessRule('Una categoría no puede ser subcategoría de sí misma.')
    const parent = this.get(parentId)
    if (parent.parentId !== null) throw businessRule('Solo se admite un nivel de subcategorías.')
    if (parent.kind !== kind) throw businessRule('La categoría principal debe ser del mismo tipo.')
  }
}
