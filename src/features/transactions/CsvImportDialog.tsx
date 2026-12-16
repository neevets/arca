import { FileUp } from 'lucide-react'
import { useState } from 'react'
import {
  CSV_FIELDS,
  type CsvField,
  type CsvImportResult,
  type CsvPreview,
} from '@shared/contracts/files'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Select } from '@/components/ui/input'
import { Switch } from '@/components/ui/misc'
import { call } from '@/lib/api'
import { useAccounts } from '@/lib/data'
import { useMutation } from '@/lib/hooks'

const FIELD_LABEL: Record<CsvField, string> = {
  date: 'Fecha',
  description: 'Descripción',
  amount: 'Importe (negativo = gasto)',
  income: 'Ingresos (columna separada)',
  expense: 'Gastos (columna separada)',
  category: 'Categoría',
  notes: 'Notas',
}

type Mapping = Record<CsvField, number | null>

export function CsvImportDialog({ onClose }: { onClose(): void }) {
  const accounts = useAccounts()
  const { run, pending } = useMutation()
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  const [mapping, setMapping] = useState<Mapping | null>(null)
  const [accountId, setAccountId] = useState<number | null>(null)
  const [dateFormat, setDateFormat] = useState<'dmy' | 'ymd' | 'mdy'>('dmy')
  const [hasHeader, setHasHeader] = useState(true)
  const [skipDuplicates, setSkipDuplicates] = useState(true)
  const [result, setResult] = useState<CsvImportResult | null>(null)
  const [error, setError] = useState<string>()

  const pick = async () => {
    const p = await run(() => call('csv.pickImport'))
    if (!p) return
    setPreview(p)
    setMapping(
      Object.fromEntries(CSV_FIELDS.map((f) => [f, p.suggestedMapping[f] ?? null])) as Mapping,
    )
    setDateFormat(p.suggestedDateFormat)
    setAccountId(accounts.data?.find((a) => !a.archived)?.id ?? null)
  }

  const submit = async () => {
    if (!preview || !mapping || accountId === null) return
    if (mapping.date === null) return setError('Indica qué columna tiene la fecha.')
    if (mapping.amount === null && mapping.income === null && mapping.expense === null)
      return setError('Indica la columna del importe.')
    setError(undefined)
    const res = await run(() =>
      call('csv.import', {
        token: preview.token,
        accountId,
        mapping: { ...mapping, date: mapping.date! },
        dateFormat,
        hasHeader,
        skipDuplicates,
      }),
    )
    if (res) setResult(res)
  }

  const columns =
    preview?.headers.map((h, i) => ({
      value: i,
      label: hasHeader
        ? h || `Columna ${i + 1}`
        : `Columna ${i + 1} (${preview.rows[0]?.[i] ?? ''})`,
    })) ?? []

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Importar movimientos desde CSV"
      description="Descarga un CSV desde la web de tu banco e indica qué contiene cada columna."
      size="lg"
      footer={
        result ? (
          <Button onClick={onClose}>Cerrar</Button>
        ) : preview ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={submit} loading={pending} disabled={accountId === null}>
              {pending
                ? 'Importando…'
                : `Importar ${preview.totalRows - (hasHeader ? 1 : 0)} filas`}
            </Button>
          </>
        ) : undefined
      }
    >
      {result ? (
        <div className="flex flex-col gap-3">
          <p className="text-lg font-semibold">
            {result.imported === 1
              ? 'Se ha importado 1 movimiento.'
              : `Se han importado ${result.imported} movimientos.`}
          </p>
          {result.skippedDuplicates > 0 && (
            <p className="text-muted-foreground">
              Se han omitido {result.skippedDuplicates} que ya existían.
            </p>
          )}
          {result.errors.length > 0 && (
            <div>
              <p className="text-danger mb-2 font-medium">
                {result.errors.length} filas no se han podido importar:
              </p>
              <ul className="max-h-48 overflow-y-auto text-sm">
                {result.errors.slice(0, 50).map((e) => (
                  <li key={e.row}>
                    Fila {e.row}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : !preview || !mapping ? (
        <div className="flex flex-col items-center py-10 text-center">
          <FileUp className="text-primary mb-3 size-8" aria-hidden />
          <p className="text-muted-foreground mb-4 max-w-md">
            Admite archivos separados por punto y coma, coma o tabulador. Podrás revisar las
            columnas antes de importar.
          </p>
          <Button onClick={pick} loading={pending}>
            Elegir archivo CSV
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <p className="text-muted-foreground text-sm">
            {preview.fileName}: {preview.totalRows - (hasHeader ? 1 : 0)} filas con datos.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Importar en la cuenta">
              <Select
                value={accountId ?? ''}
                onChange={(e) => setAccountId(Number(e.target.value))}
              >
                {accounts.data
                  ?.filter((a) => !a.archived)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Formato de fecha">
              <Select
                value={dateFormat}
                onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}
              >
                <option value="dmy">Día/mes/año (31/12/2026)</option>
                <option value="ymd">Año-mes-día (2026-12-31)</option>
                <option value="mdy">Mes/día/año (12/31/2026)</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {CSV_FIELDS.map((f) => (
              <Field key={f} label={FIELD_LABEL[f]}>
                <Select
                  value={mapping[f] ?? ''}
                  onChange={(e) =>
                    setMapping({
                      ...mapping,
                      [f]: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                >
                  <option value="">No importar</option>
                  {columns.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            <label className="flex items-center justify-between gap-4">
              <span>La primera fila contiene los nombres de las columnas</span>
              <Switch
                checked={hasHeader}
                onCheckedChange={setHasHeader}
                label="La primera fila contiene los nombres de las columnas"
              />
            </label>
            <label className="flex items-center justify-between gap-4">
              <span>Omitir movimientos que ya existan (misma fecha, importe y descripción)</span>
              <Switch
                checked={skipDuplicates}
                onCheckedChange={setSkipDuplicates}
                label="Omitir duplicados"
              />
            </label>
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Primeras filas del archivo</caption>
              <thead className="bg-surface-muted">
                <tr>
                  {preview.headers.map((h, i) => (
                    <th
                      key={i}
                      scope="col"
                      className="px-3 py-2 text-left font-medium whitespace-nowrap"
                    >
                      {hasHeader ? h : `Columna ${i + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {preview.rows.slice(hasHeader ? 1 : 0, hasHeader ? 6 : 5).map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) => (
                      <td key={j} className="px-3 py-1.5 whitespace-nowrap">
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  )
}
