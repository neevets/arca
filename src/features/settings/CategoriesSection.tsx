import { Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { CategoryDTO, CategoryKind } from '@shared/contracts/categories'
import type { ColorName, IconName } from '@shared/contracts/define'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select } from '@/components/ui/input'
import { Badge, RowMenu, Segmented, Switch } from '@/components/ui/misc'
import { IconPicker } from '@/components/pickers'
import { CategoryIcon } from '@/components/visuals'
import { call } from '@/lib/api'
import { undoAction, useMutation, useQuery } from '@/lib/hooks'
import { cn } from '@/lib/utils'

export function CategoriesSection() {
  const [kind, setKind] = useState<CategoryKind>('expense')
  const [showArchived, setShowArchived] = useState(false)
  const { data } = useQuery(`categories-all`, () =>
    call('categories.list', { includeArchived: true }),
  )
  const { attempt } = useMutation()
  const [editing, setEditing] = useState<{
    category: CategoryDTO | null
    parentId: number | null
  } | null>(null)

  const list = (data ?? []).filter((c) => c.kind === kind && (showArchived || !c.archived))
  const parents = list.filter((c) => c.parentId === null)

  const remove = async (c: CategoryDTO) => {
    const ok = await confirm({
      title: `¿Eliminar «${c.name}»?`,
      message:
        'Solo se pueden eliminar categorías sin movimientos ni subcategorías. Si ya la has usado, archívala para que deje de aparecer.',
      confirmLabel: 'Eliminar',
    })
    if (ok) await attempt(() => call('categories.delete', { id: c.id }), 'Categoría eliminada')
  }

  const row = (c: CategoryDTO, child: boolean) => (
    <li
      key={c.id}
      className={cn(
        'flex items-center gap-3 py-2',
        child && 'pl-6 sm:pl-10',
        c.archived && 'opacity-60',
      )}
    >
      {child ? (
        <span className="text-muted-foreground" aria-hidden>
          └
        </span>
      ) : (
        <CategoryIcon icon={c.icon} color={c.color} size="sm" />
      )}
      <span className="min-w-0 flex-1">{c.name}</span>
      {c.isEssential && !child && <Badge tone="primary">Esencial</Badge>}
      {c.archived && <Badge>Archivada</Badge>}
      <span className="text-muted-foreground hidden w-28 text-right text-sm sm:block">
        {c.usageCount === 1 ? '1 movimiento' : `${c.usageCount} movimientos`}
      </span>
      <RowMenu
        label={`Acciones de ${c.name}`}
        actions={[
          { label: 'Editar', onSelect: () => setEditing({ category: c, parentId: c.parentId }) },
          {
            label: 'Añadir subcategoría',
            onSelect: () => setEditing({ category: null, parentId: c.id }),
            hidden: child || c.archived,
          },
          {
            label: c.archived ? 'Recuperar' : 'Archivar',
            onSelect: () =>
              void attempt(
                () => call('categories.setArchived', { id: c.id, archived: !c.archived }),
                {
                  message: c.archived ? 'Categoría recuperada' : 'Categoría archivada',
                  detail: c.name,
                  action: undoAction(
                    () => call('categories.setArchived', { id: c.id, archived: c.archived }),
                    { done: 'Cambio deshecho' },
                  ),
                },
              ),
          },
          { label: 'Eliminar', danger: true, onSelect: () => void remove(c) },
        ]}
      />
    </li>
  )

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Tipo de categoría"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'expense', label: 'Gastos' },
            { value: 'income', label: 'Ingresos' },
          ]}
        />
        <div className="flex items-center gap-2">
          <label className="text-muted-foreground flex items-center gap-2 text-sm">
            <Switch
              checked={showArchived}
              onCheckedChange={setShowArchived}
              label="Mostrar archivadas"
            />
            Mostrar archivadas
          </label>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEditing({ category: null, parentId: null })}
          >
            <Plus /> Nueva categoría
          </Button>
        </div>
      </div>
      <ul className="bg-surface divide-y rounded-xl border px-4">
        {parents.map((p) => [
          row(p, false),
          ...list.filter((c) => c.parentId === p.id).map((c) => row(c, true)),
        ])}
      </ul>
      {editing && (
        <CategoryDialog
          kind={kind}
          category={editing.category}
          parentId={editing.parentId}
          parents={(data ?? []).filter(
            (c) => c.kind === kind && c.parentId === null && !c.archived,
          )}
          hasChildren={(data ?? []).some(
            (c) => editing.category !== null && c.parentId === editing.category.id,
          )}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

function CategoryDialog({
  kind,
  category,
  parentId: initialParent,
  parents,
  hasChildren,
  onClose,
}: {
  kind: CategoryKind
  category: CategoryDTO | null
  parentId: number | null
  parents: CategoryDTO[]
  hasChildren: boolean
  onClose(): void
}) {
  const { run, pending } = useMutation()
  const [name, setName] = useState(category?.name ?? '')
  const [parentId, setParentId] = useState(initialParent ? String(initialParent) : '')
  const [isEssential, setIsEssential] = useState(category?.isEssential ?? false)
  // Colors are no longer chosen in the interface; the stored value is kept.
  const color: ColorName = category?.color ?? 'blue'
  const [icon, setIcon] = useState<IconName>(category?.icon ?? 'tag')
  const [touched, setTouched] = useState(false)

  const error = name.trim() ? undefined : 'Ponle un nombre.'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (error) return
    const base = {
      name: name.trim(),
      parentId: parentId ? Number(parentId) : null,
      isEssential,
      color,
      icon,
    }
    const ok = category
      ? await run(
          () => call('categories.update', { ...base, id: category.id }),
          'Categoría actualizada',
        )
      : await run(() => call('categories.create', { ...base, kind }), 'Categoría creada')
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={category ? 'Editar categoría' : parentId ? 'Nueva subcategoría' : 'Nueva categoría'}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Nombre" error={touched ? error : undefined}>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        {!hasChildren && (
          <Field label="Dentro de" hint="Déjalo vacío para que sea una categoría principal.">
            <Select value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">Ninguna (categoría principal)</option>
              {parents
                .filter((p) => p.id !== category?.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        {kind === 'expense' && !parentId && (
          <label className="flex items-start justify-between gap-4">
            <span>
              <span className="block">Gasto esencial</span>
              <span className="text-muted-foreground text-sm">
                Imprescindible para vivir (vivienda, comida…). Se usa para calcular el fondo de
                emergencia.
              </span>
            </span>
            <Switch checked={isEssential} onCheckedChange={setIsEssential} label="Gasto esencial" />
          </label>
        )}
        {!parentId && (
          <>
            <IconPicker value={icon} onChange={setIcon} />
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            {category ? 'Guardar cambios' : 'Crear'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
