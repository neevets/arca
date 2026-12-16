# Arca — Arquitectura

Arca es una aplicación de escritorio de finanzas personales, local-first, para una
persona sin conocimientos técnicos. Este documento recoge las decisiones de diseño,
el esquema de datos, los riesgos identificados y el plan por fases.

## 1. Stack

| Capa                | Tecnología                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Shell de escritorio | Electron 45 + electron-vite                                                                 |
| UI                  | React 19, TypeScript (strict), Tailwind CSS 4, componentes estilo shadcn/ui (Radix), Lucide |
| Estado de UI        | Zustand                                                                                     |
| Gráficos            | Recharts                                                                                    |
| Base de datos       | SQLite cifrado con `better-sqlite3-multiple-ciphers` (alias `better-sqlite3`) + Drizzle ORM |
| Validación          | Zod (en el proceso principal para todo IPC)                                                 |
| Pruebas             | Vitest (unitarias/integración), Playwright (E2E sobre Electron)                             |
| Distribución        | electron-builder (instalador NSIS para Windows)                                             |
| Paquetes            | pnpm                                                                                        |

`better-sqlite3-multiple-ciphers` es un fork de `better-sqlite3` que compila
[SQLite3MultipleCiphers](https://utelle.github.io/SQLite3MultipleCiphers/). Se instala con
un alias de pnpm (`"better-sqlite3": "npm:better-sqlite3-multiple-ciphers"`), de modo que
Drizzle y los tipos de `better-sqlite3` funcionan sin cambios. Incluye binarios N-API
precompilados para Windows, macOS y Linux, válidos tanto en Node como en Electron.

## 2. Procesos y capas

```
┌──────────────────────── Renderer (sandbox, sin Node) ───────────────────────┐
│ React · Zustand · Recharts   →   call('accounts.list', payload)            │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        │ contextBridge (lista blanca de canales)
┌──────────────────────── Preload (sandbox) ─────────────────────────────────┐
│ Expone `window.arca` congelado: una función por canal de la lista blanca   │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        │ ipcRenderer.invoke
┌──────────────────────── Main (Node) ───────────────────────────────────────┐
│ core/ipc/handle.ts verifica el frame emisor, valida con Zod, mapea errores │
│ ipc/*.ts           registra los handlers de cada grupo de canales          │
│ modules/<feature>/                                                         │
│   domain.ts        reglas financieras puras (sin E/S)                      │
│   service.ts       casos de uso, transacciones SQLite                      │
│   repository.ts    consultas Drizzle (parametrizadas)                      │
│ core/db            conexión cifrada, migraciones (PRAGMA user_version)     │
│ core/crypto        keystore (safeStorage / contraseña), cifrado de copias  │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Domain**: funciones puras y testeables (dinero, fechas, recurrencias, presupuestos,
  amortización, fondo de emergencia, estimación de objetivos). No importa Node, Electron
  ni React.
- **Application**: servicios que orquestan repositorios y reglas de dominio. Toda operación
  que toca varias filas o cuentas (transferencias, pagos de deudas, restauraciones) se
  ejecuta dentro de `db.transaction()`.
- **Infrastructure**: repositorios Drizzle, conexión SQLite, keystore, sistema de ficheros.
- **Presentation**: renderer React y adaptadores IPC. Los componentes solo muestran datos
  ya calculados por el proceso principal; no contienen reglas financieras.

### Estructura de directorios

```
src/
  shared/                 código puro compartido por main, preload y renderer
    money.ts              céntimos ↔ texto es-ES
    dates.ts              fechas ISO locales (YYYY-MM-DD), meses
    format.ts             formato es-ES de fechas y porcentajes
    contracts/            esquemas Zod de entrada y tipos de salida por canal
    ipc/                  lista de canales (usada por el preload) y sobre de respuesta
    errors.ts             códigos de error compartidos
  main/
    index.ts              ciclo de vida, ventana, endurecimiento de seguridad
    security.ts           protocolo app://, CSP, navegación, permisos
    session.ts            apertura/bloqueo de la base de datos y modo de protección
    platform.ts           adaptadores de Electron (safeStorage, rutas)
    services.ts           composición de servicios por sesión abierta
    core/
      db/                 conexión, esquema Drizzle, migraciones SQL, seed
      crypto/             AES-GCM, keystore y formato de copias
      ipc/handle.ts       registro validado de handlers
    ipc/                  handlers: finanzas, sistema (sesión, seguridad, copias), ficheros
    modules/
      accounts/ transactions/ categories/ budgets/ pots/ recurring/ debts/ wealth/
      dashboard/ reports/ backup/ settings/ security/ csv/ attachments/ onboarding/
  preload/index.ts
  renderer/
    index.html
    src/
      app/                layout, navegación, providers
      components/ui/      primitivas estilo shadcn/ui
      features/<módulo>/  páginas y componentes de cada módulo
      lib/                cliente API, formato, hooks
tests/
  unit/                   Vitest
  e2e/                    Playwright
```

## 3. Modelo de datos

Reglas generales:

- **Dinero en céntimos enteros** (`INTEGER`). Nunca `REAL`.
- **Fechas como texto ISO local** `YYYY-MM-DD` (sin zona horaria: un gasto del día 31 es
  del día 31 en cualquier huso). Meses como `YYYY-MM`.
- **El saldo de una cuenta no se almacena**: es `SUM(amount_cents)` de sus movimientos.
  Única fuente de verdad, imposible que se desincronice.
- Los movimientos guardan el importe **con signo desde el punto de vista de la cuenta**
  (positivo entra, negativo sale). `CHECK` en SQLite impone la coherencia signo/tipo.

```
settings        key PK, value (JSON)
accounts        id, name, type[checking|cash|savings|deposit|other], is_liquid, color,
                sort_order, archived_at, created_at
categories      id, name, kind[income|expense], parent_id → categories, is_essential,
                color, icon, sort_order, archived_at
transactions    id, account_id → accounts, kind[opening|income|expense|transfer|adjustment],
                amount_cents (con signo), date, category_id → categories, description,
                notes, transfer_id (une las dos patas), adjustment_reason[loss|theft|error|other],
                recurring_id → recurring_items, created_at, updated_at
attachments     id, transaction_id → transactions (CASCADE), file_name, mime_type,
                size_bytes, data BLOB
budgets         id, category_id → categories, month, amount_cents, UNIQUE(category_id, month)
pots            id, kind[emergency|goal], name, target_cents, target_date,
                planned_monthly_cents, account_id → accounts, color, icon,
                created_at, completed_at, archived_at   (máx. 1 de tipo emergency)
pot_movements   id, pot_id → pots (CASCADE), amount_cents (con signo), date, note
recurring_items id, name, kind[income|expense], amount_cents (>0), account_id, category_id,
                frequency[weekly|monthly|quarterly|yearly], interval, start_date,
                next_due_date, end_date, is_bill, bill_type, auto_register, notes, active
debts           id, name, lender, kind, initial_balance_cents, interest_rate_bps,
                monthly_payment_cents, start_date, due_day, account_id, notes,
                created_at, paid_off_at, archived_at
debt_payments   id, debt_id → debts (CASCADE), date, amount_cents, principal_cents,
                interest_cents (principal + interest = amount), transaction_id
```

### Decisiones financieras

- **Transferencias**: dos filas `kind='transfer'` con el mismo `transfer_id`, importes
  opuestos, creadas/editadas/borradas en una transacción. No cuentan como ingreso ni gasto.
- **Ajustes de saldo**: movimiento `kind='adjustment'` con motivo (pérdida, robo, error,
  otro). "Fijar saldo a X" calcula la diferencia y crea el ajuste: el historial nunca se
  reescribe. Los ajustes no cuentan como ingreso ni gasto en informes.
- **Saldo inicial**: movimiento `kind='opening'`.
- **Fondo de emergencia y objetivos = apartados virtuales (`pots`)**. El dinero sigue en
  sus cuentas; el apartado solo lo "reserva". Así:
  - Patrimonio neto = Σ saldos de cuentas − Σ deuda pendiente (el apartado no suma).
  - Capital disponible = Σ saldos de cuentas líquidas − Σ apartados.
  - Nunca se cuenta el mismo euro dos veces. Si lo reservado supera lo líquido se avisa.
- **Gastos esenciales mensuales**: valor manual si la usuaria lo fija; si no, media de los
  gastos en categorías esenciales de los 3 últimos meses completos; si no hay datos, suma
  de presupuestos esenciales.
- **Presupuestos**: un importe por categoría y mes. Un mes sin fila hereda el último valor
  anterior (el presupuesto "se repite" hasta que se cambia, sin perder el histórico).
  El presupuesto de una categoría padre incluye sus subcategorías.
- **Deudas**: el pago se reparte en interés (`pendiente × TIN / 12`) y capital; la parte de
  capital reduce la deuda. El pago genera además un gasto en la cuenta de cargo.
- **Recurrencias y facturas** comparten `recurring_items`. Las de registro automático se
  materializan al abrir la app (idempotente: avanza `next_due_date` en la misma
  transacción). Las manuales aparecen como pendientes para "Marcar como pagada".

## 4. Seguridad

- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`.
- El renderer compilado se sirve desde un protocolo propio (`app://arca`) que no permite
  salir de su carpeta. Cada respuesta lleva una CSP estricta por cabecera
  (`default-src 'none'`, `script-src 'self'`, sin `unsafe-eval`, sin orígenes remotos).
- El sandbox se activa con `app.enableSandbox()` para todos los procesos. Solo las pruebas
  E2E pueden desactivarlo (`ARCA_E2E_NO_SANDBOX=1`, necesario al ejecutar como root en
  Linux), y únicamente con la app sin empaquetar: el instalador ignora esa variable.
- Navegación bloqueada (`will-navigate`), `window.open` denegado, permisos (cámara,
  notificaciones web, etc.) denegados.
- El preload expone únicamente los canales declarados. Cada handler comprueba que el frame
  emisor es la app y valida el payload con Zod antes de ejecutar nada.
- Consultas siempre parametrizadas (Drizzle / sentencias preparadas).
- Sin red: ninguna petición saliente, sin telemetría, sin actualizaciones automáticas.

### Cifrado frente a bloqueo

|                                         | Cifrado de datos (real)                                                                                             | Bloqueo de pantalla                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Qué protege                             | El fichero `arca.db` y las copias                                                                                   | Lo que se ve en pantalla                 |
| Mecanismo                               | SQLite3MultipleCiphers (ChaCha20-Poly1305) con clave aleatoria de 256 bits                                          | PIN (hash scrypt) que oculta la interfaz |
| Clave                                   | Protegida por Windows (DPAPI vía la API asíncrona de `safeStorage`) o por contraseña maestra (scrypt → AES-256-GCM) | —                                        |
| Si alguien copia el fichero             | No puede leerlo                                                                                                     | No aplica                                |
| Si alguien usa el PC con la app abierta | Los datos ya están descifrados en memoria                                                                           | Debe conocer el PIN                      |

Copias de seguridad: volcado JSON de todas las tablas, cifrado con AES-256-GCM y clave
derivada con scrypt (N=2^17) a partir de la contraseña de copia. Formato:
`ARCABK01` + cabecera JSON (sal, iv, parámetros) + texto cifrado + etiqueta GCM. Solo se
usa `node:crypto`; no hay criptografía propia.

## 5. Riesgos

| Riesgo                                    | Mitigación                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| Errores de redondeo con decimales         | Céntimos enteros, parseo de texto sin `parseFloat`                            |
| Saldos desincronizados                    | Saldo derivado de movimientos, nunca almacenado                               |
| Transferencia a medias si falla algo      | Transacción SQLite; tests de atomicidad                                       |
| Doble contabilización de ahorros          | Apartados virtuales separados de cuentas                                      |
| Pérdida de datos por olvido de contraseña | Modo por defecto protegido por Windows; aviso claro; copias cifradas          |
| Corrupción al restaurar                   | Restauración en transacción con validación previa y copia del estado anterior |
| Recurrencias duplicadas                   | Materialización idempotente avanzando `next_due_date` en la misma transacción |
| Fechas fin de mes (31 → febrero)          | Recurrencias ancladas al día original con recorte al último día del mes       |
| Módulo nativo incompatible con Electron   | Binarios N-API precompilados (independientes de ABI)                          |
| Inyección vía IPC / XSS                   | Validación Zod, CSP, sandbox, React escapa por defecto                        |
| `safeStorage` débil en Linux sin llavero  | Se detecta (`basic_text`) y se recomienda contraseña maestra                  |
| Ficheros CSV con formatos variados        | Detección de separador y formato decimal, vista previa antes de importar      |

## 6. Fases

1. **Fundaciones**: scaffold, seguridad de Electron, BD cifrada, migraciones, IPC validado.
2. **MVP**: cuentas, movimientos, categorías, transferencias, ajustes, presupuestos, fondo
   de emergencia, dashboard, copias cifradas, onboarding, ajustes de seguridad.
3. **Módulos secundarios**: objetivos de ahorro, deudas, facturas y suscripciones con
   calendario, movimientos recurrentes, informes (CSV/PDF), importación/exportación CSV,
   adjuntos.
4. **Calidad y distribución**: E2E, CI, instalador NSIS, documentación.

Las cuatro fases están implementadas. Las pruebas que las verifican se describen en el
[README](../README.md#pruebas).
