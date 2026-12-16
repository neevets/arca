import { describe, expect, it } from 'vitest'
import {
  escapeCell,
  parseCsv,
  parseDate,
  suggestDateFormat,
  suggestMapping,
  toCsv,
} from '../../src/main/modules/csv/csv'
import { account, createTestApp, expense, income } from './helpers'

describe('CSV: utilidades', () => {
  it('protege contra inyección de fórmulas y escapa separadores', () => {
    expect(escapeCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(escapeCell('-12,50', false)).toBe('-12,50')
    expect(escapeCell('@SUM')).toBe("'@SUM")
    expect(escapeCell('Pan; leche')).toBe('"Pan; leche"')
    expect(
      toCsv(
        [
          ['a', 'b'],
          ['=1', '-5'],
        ],
        [1],
      ).startsWith("﻿a;b\r\n'=1;-5"),
    ).toBe(true)
  })

  it('detecta separador, columnas y formato de fecha', () => {
    const { rows, delimiter } = parseCsv('﻿Fecha;Concepto;Importe\n01/02/2024;Mercadona;-23,40\n')
    expect(delimiter).toBe(';')
    expect(rows[1]).toEqual(['01/02/2024', 'Mercadona', '-23,40'])
    expect(suggestMapping(['F. Valor', 'Concepto', 'Importe', 'Saldo'])).toEqual({
      date: 0,
      description: 1,
      amount: 2,
    })
    expect(suggestMapping(['Fecha', 'Descripción', 'Cargo', 'Abono'])).toEqual({
      date: 0,
      description: 1,
      expense: 2,
      income: 3,
    })
    expect(suggestDateFormat(['2024-02-01'])).toBe('ymd')
    expect(suggestDateFormat(['02/25/2024'])).toBe('mdy')
    expect(suggestDateFormat(['25/02/2024'])).toBe('dmy')
  })

  it('interpreta fechas de banco', () => {
    expect(parseDate('01/02/2024', 'dmy')).toBe('2024-02-01')
    expect(parseDate('1-2-24', 'dmy')).toBe('2024-02-01')
    expect(parseDate('2024.02.01', 'ymd')).toBe('2024-02-01')
    expect(parseDate('2024-02-01T10:00:00', 'ymd')).toBe('2024-02-01')
    expect(parseDate('31/02/2024', 'dmy')).toBeNull()
    expect(parseDate('hola', 'dmy')).toBeNull()
  })
})

describe('CSV: importación y exportación', () => {
  const file = [
    'Fecha;Concepto;Importe;Categoría',
    '01/06/2024;Nómina junio;1.850,00;Nómina',
    '03/06/2024;Mercadona;-45,30;supermercado',
    '04/06/2024;Fecha mala;-1;',
    '32/06/2024;Error;-1;',
    '05/06/2024;Sin importe;;',
    '06/06/2024;"Cena; amigos";-60;',
  ].join('\n')

  it('importa filas válidas, informa errores y evita duplicados', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 0)
    const preview = app.csv.preview('banco.csv', file)
    expect(preview.suggestedMapping).toMatchObject({
      date: 0,
      description: 1,
      amount: 2,
      category: 3,
    })
    const mapping = {
      date: 0,
      description: 1,
      amount: 2,
      income: null,
      expense: null,
      category: 3,
      notes: null,
    }
    const res = app.csv.import({
      token: preview.token,
      accountId: a.id,
      mapping,
      dateFormat: 'dmy',
      hasHeader: true,
      skipDuplicates: true,
    })
    expect(res.imported).toBe(4)
    expect(res.errors.map((e) => e.row)).toEqual([5, 6])
    expect(app.accounts.get(a.id).balanceCents).toBe(185000 - 4530 - 100 - 6000)
    const merc = app.transactions.list({ search: 'Mercadona', limit: 5, offset: 0 }).items[0]!
    expect(merc.categoryName).toBe('Supermercado')

    const again = app.csv.preview('banco.csv', file)
    const res2 = app.csv.import({
      token: again.token,
      accountId: a.id,
      mapping,
      dateFormat: 'dmy',
      hasHeader: true,
      skipDuplicates: true,
    })
    expect(res2).toMatchObject({ imported: 0, skippedDuplicates: 4 })
    expect(() =>
      app.csv.import({
        token: again.token,
        accountId: a.id,
        mapping,
        dateFormat: 'dmy',
        hasHeader: true,
        skipDuplicates: true,
      }),
    ).toThrow(/vuelve a seleccionarlo/)
  })

  it('admite columnas separadas de cargos y abonos', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 0)
    const p = app.csv.preview(
      'x.csv',
      'Fecha,Concepto,Cargo,Abono\n2024-06-01,Luz,50.20,\n2024-06-02,Bizum,,15\n',
    )
    app.csv.import({
      token: p.token,
      accountId: a.id,
      mapping: {
        date: 0,
        description: 1,
        amount: null,
        expense: 2,
        income: 3,
        category: null,
        notes: null,
      },
      dateFormat: 'ymd',
      hasHeader: true,
      skipDuplicates: false,
    })
    expect(app.accounts.get(a.id).balanceCents).toBe(-5020 + 1500)
  })

  it('exporta movimientos con formato español', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 1000)
    expense(app, a.id, 1234, 'Supermercado', '2024-06-03')
    const { csv, count } = app.csv.exportTransactions({})
    expect(count).toBe(2)
    expect(csv).toContain('03/06/2024;Gasto;Supermercado;Banco;Gasto;-12,34;')
    expect(csv.split('\r\n')[0]).toBe('﻿Fecha;Descripción;Categoría;Cuenta;Tipo;Importe;Notas')
  })
})

describe('informes', () => {
  it('balance por meses, comparación con el periodo anterior y gastos por categoría', () => {
    const app = createTestApp('2024-06-15')
    const a = account(app, 'Banco', 100000)
    income(app, a.id, 200000, '2024-03-01')
    expense(app, a.id, 50000, 'Alquiler o hipoteca', '2024-03-02')
    income(app, a.id, 200000, '2024-05-01')
    expense(app, a.id, 50000, 'Alquiler o hipoteca', '2024-05-02')
    expense(app, a.id, 30000, 'Supermercado', '2024-06-03')
    const r = app.reports.overview('2024-04', '2024-06')
    expect(r.months.map((m) => [m.month, m.incomeCents, m.expenseCents])).toEqual([
      ['2024-04', 0, 0],
      ['2024-05', 200000, 50000],
      ['2024-06', 0, 30000],
    ])
    expect(r.totals).toEqual({
      incomeCents: 200000,
      expenseCents: 80000,
      netCents: 120000,
      savingsRate: 0.6,
    })
    expect(r.previous).toMatchObject({
      from: '2024-01',
      to: '2024-03',
      incomeCents: 200000,
      expenseCents: 50000,
    })
    expect(r.categories.map((c) => [c.name, c.amountCents, c.share, c.previousCents])).toEqual([
      ['Vivienda', 50000, 0.625, 50000],
      ['Alimentación', 30000, 0.375, 0],
    ])
    expect(r.netWorth.at(-1)!.netWorthCents).toBe(100000 + 400000 - 130000)
    const rows = app.reports.toRows(r)
    expect(rows[0]).toEqual([
      'Mes',
      'Ingresos',
      'Gastos',
      'Ahorro',
      'Tasa de ahorro',
      'Patrimonio neto',
    ])
    expect(rows[4]).toEqual(['Total', '2000,00', '800,00', '1200,00', '60,0 %', ''])
  })
})

describe('adjuntos', () => {
  it('guarda, lista y borra adjuntos validando tipo y tamaño', () => {
    const app = createTestApp()
    const a = account(app, 'Banco', 1000)
    const { transaction } = expense(app, a.id, 100, null)
    const list = app.attachments.add(transaction.id, [
      { name: 'ticket.PDF', data: Buffer.from('%PDF-1.4') },
    ])
    expect(list[0]).toMatchObject({
      fileName: 'ticket.PDF',
      mimeType: 'application/pdf',
      sizeBytes: 8,
    })
    expect(app.transactions.get(transaction.id).attachmentCount).toBe(1)
    expect(() =>
      app.attachments.add(transaction.id, [{ name: 'virus.exe', data: Buffer.from('x') }]),
    ).toThrow(/no es un tipo/)
    expect(() =>
      app.attachments.add(transaction.id, [
        { name: 'g.png', data: Buffer.alloc(10 * 1024 * 1024 + 1) },
      ]),
    ).toThrow(/10 MB/)
    expect(app.attachments.get(list[0]!.id).data.toString()).toBe('%PDF-1.4')
    app.transactions.delete(transaction.id)
    expect(() => app.attachments.get(list[0]!.id)).toThrow(/adjunto/)
  })
})
