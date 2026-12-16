# Arca — Architecture

Arca is a local-first personal finance desktop app for a non-technical user. This document
records the design decisions, the data model, the identified risks and the phases.

## 1. Stack

| Layer         | Technology                                                                                |
| ------------- | ----------------------------------------------------------------------------------------- |
| Desktop shell | Tauri 2 (WebView2 on Windows), plugins: dialog, opener, single-instance                   |
| Engine        | Rust: `rusqlite` with bundled SQLCipher, RustCrypto (`aes-gcm`, `scrypt`), `serde`        |
| UI            | React 19, TypeScript (strict), Tailwind CSS 4, shadcn/ui-style components (Radix), Lucide |
| UI state      | Zustand                                                                                   |
| Charts        | Recharts                                                                                  |
| Tests         | `cargo test` (unit + integration), Vitest (frontend helpers), Playwright (E2E)            |
| Distribution  | Tauri bundler: per-user NSIS installer for Windows                                        |
| Packages      | Cargo workspace (`crates/core`, `src-tauri`) and pnpm                                     |

## 2. Processes and layers

```
┌──────────── WebView2 (no Node, no Tauri APIs except `rpc`) ───────────────┐
│ React · Zustand · Recharts  →  call('accounts.list', payload)            │
│                                  = invoke('rpc', { channel, input })     │
└──────────────────────────────────────┬───────────────────────────────────┘
                                       │ Tauri IPC (capability: allow-rpc only)
┌──────────── src-tauri (shell) ───────▼───────────────────────────────────┐
│ rpc command → spawn_blocking(App::dispatch)                              │
│ Platform impl: native dialogs, open with default app, PrintToPdf         │
│ OsProtector impl: DPAPI · navigation lock · periodic tick · shutdown     │
└──────────────────────────────────────┬───────────────────────────────────┘
                                       │ plain Rust calls
┌──────────── crates/core (engine, no GUI dependency) ─────────────────────┐
│ rpc.rs       channel whitelist, payload parsing and validation, routing  │
│ session.rs   keystore, opening/locking the database, master password     │
│ modules/     one module per feature: domain rules + SQL in transactions  │
│ db/          SQLCipher connection, migrations, seed, nested savepoints   │
│ crypto/      AES-GCM + scrypt, keystore file, backup file format         │
└──────────────────────────────────────────────────────────────────────────┘
```

- The engine knows nothing about Tauri. What it needs from the desktop is the `Platform`
  trait (dialogs, folders, opening files, printing) and the `OsProtector` trait (DPAPI).
  That makes every channel testable end to end with fakes.
- Each module keeps its pure rules (e.g. `debts::split_payment`, `budgets::evaluate`,
  `pots::project_goal`) as plain functions with unit tests, next to the functions that read
  and write the database.
- Every operation that touches several rows or accounts (transfers, debt payments,
  onboarding, restores) runs inside `ctx.tx(...)`: a SQLite savepoint, nestable.
- React components only show data the engine already computed; they hold no financial
  rules. `src/shared/contracts` types every channel's input and output.
- Native dialogs and slow work (scrypt) run in `spawn_blocking`, never on the UI thread, and
  without holding the session lock while a dialog is open.

## 3. Data model

General rules:

- **Money is integer cents** (`INTEGER`). Never `REAL`.
- **Dates are local ISO text** `YYYY-MM-DD` (no time zone: an expense on the 31st is on the
  31st everywhere). Months are `YYYY-MM`.
- **An account's balance is never stored**: it is `SUM(amount_cents)` of its movements. One
  source of truth that cannot drift.
- Movements store the amount **signed from the account's point of view** (positive comes
  in, negative goes out). SQLite `CHECK` constraints enforce sign/kind consistency.

```
settings        key PK, value (JSON)
accounts        id, name, type[checking|cash|savings|deposit|other], is_liquid, color,
                sort_order, archived_at, created_at
categories      id, system_key, name, kind[income|expense], parent_id → categories, is_essential,
                color, icon, sort_order, archived_at
transactions    id, account_id → accounts, kind[opening|income|expense|transfer|adjustment],
                amount_cents (signed), date, category_id → categories, description,
                notes, transfer_id (joins both legs), adjustment_reason[loss|theft|error|other],
                recurring_id → recurring_items, created_at, updated_at
attachments     id, transaction_id → transactions (CASCADE), file_name, mime_type,
                size_bytes, data BLOB
budgets         id, category_id → categories, month, amount_cents, UNIQUE(category_id, month)
pots            id, kind[emergency|goal], name, target_cents, target_date,
                planned_monthly_cents, account_id → accounts, color, icon,
                created_at, completed_at, archived_at   (at most one emergency pot)
pot_movements   id, pot_id → pots (CASCADE), amount_cents (signed), date, note
recurring_items id, name, kind[income|expense], amount_cents (>0), account_id, category_id,
                frequency[weekly|monthly|quarterly|yearly], interval, start_date,
                next_due_date, end_date, is_bill, bill_type, auto_register, notes, active
debts           id, name, lender, kind, initial_balance_cents, interest_rate_bps,
                monthly_payment_cents, start_date, due_day, account_id, notes,
                created_at, paid_off_at, archived_at
debt_payments   id, debt_id → debts (CASCADE), date, amount_cents, principal_cents,
                interest_cents (principal + interest = amount), transaction_id
```

Migrations live in `crates/core/migrations/NNNN_name.sql`, are embedded in the binary and
applied in order inside a transaction when the database opens; `PRAGMA user_version`
records the last one. A backup from a newer schema is refused.

### Financial decisions

- **Transfers**: two `kind='transfer'` rows sharing a `transfer_id`, with opposite amounts,
  created, edited and deleted in one transaction. Never income or expense.
- **Balance adjustments**: a `kind='adjustment'` movement with a reason (loss, theft,
  error, other). "Set the balance to X" computes the difference and records it: history is
  never rewritten. Adjustments are neither income nor expense in reports.
- **Opening balance**: a `kind='opening'` movement.
- **Emergency fund and goals are virtual pots**. The money stays in its accounts; a pot
  only reserves it. So:
  - Net worth = Σ account balances − Σ outstanding debt (pots do not add up).
  - Available = Σ liquid account balances − Σ pots.
  - No euro is counted twice. If pots exceed liquid money, the dashboard warns.
- **Essential monthly spending**: the user's manual value if set; otherwise the average
  spending in essential categories over the last 3 full months; with no data, the sum of
  essential budgets.
- **Budgets**: one amount per category and month. A month without a row inherits the last
  earlier value (a budget repeats until changed, keeping history). A parent category's
  budget includes its subcategories. Alerts at 80 % and above 100 %.
- **Debts**: a payment is split into interest (`outstanding × rate / 12`) and principal;
  the principal reduces the debt. The payment can also record an expense in an account.
- **Recurring items and bills** share `recurring_items`. Auto-registered ones are created
  when the app opens and on a periodic tick (idempotent: `next_due_date` advances in the
  same transaction). Manual ones show as pending until marked paid.

## 4. Security

- **Single command surface**: the shell registers one Tauri command, `rpc`. `build.rs`
  declares it as the only app command and `capabilities/main.json` grants only
  `allow-rpc` to the main window; no other Tauri or plugin API is reachable from the page
  (`withGlobalTauri` is off).
- **Validation in the engine**: `rpc::dispatch` accepts only the channels in `CHANNELS`
  (a Rust test checks they match `src/shared/ipc/channels.ts`), parses every payload into
  typed structs (unknown shapes are rejected with the field path) and validates ranges,
  lengths, dates and ids before running anything.
- **Parameterized SQL** everywhere (`rusqlite` parameters; `LIKE` searches escape `%`/`_`).
  Table names in the backup code come only from a fixed list.
- **CSP** (`tauri.conf.json`): `default-src 'none'`, `script-src 'self'`, no `eval`, no
  remote origins, `connect-src` limited to Tauri's IPC. `'unsafe-inline'` is allowed only
  for styles, which Radix and Recharts set inline.
- **Navigation**: `on_navigation` allows only the bundled app's origin; `on_new_window`
  denies every new window; dropped files cannot navigate the page.
- **Single instance**: a second launch focuses the open window instead of opening the
  database twice.
- **Offline**: no telemetry, and fonts and icons are bundled. The only outgoing request is
  the update check, and it can be turned off in Ajustes:
  - The Rust shell (`src-tauri/src/updates.rs`, Tauri's updater plugin) downloads
    `latest.json` from the repository's GitHub Releases, sending no user data.
  - The webview cannot make that request: the CSP and its capabilities are unchanged, and the
    window is granted none of the plugin's commands.
  - A downloaded installer runs only if its minisign signature matches the public key in
    `tauri.conf.json`.
  - The data is closed before the installer starts.
  - Development builds, the `e2e` build and non-Windows systems never check.
- **Test-only code** (`e2e` feature: scripted dialogs and a data folder from
  `ARCA_USER_DATA_DIR`; the `arca-e2e-bridge` binary) is behind Cargo features that the
  release build never enables.

### Encryption versus screen lock

|                                  | Data encryption (real)                                                   | Screen lock                               |
| -------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| Protects                         | `arca.db` and the backups                                                | What is on screen                         |
| Mechanism                        | SQLCipher (AES-256, HMAC-SHA512 per page) with a random 256-bit key      | A PIN (scrypt hash) that hides the UI     |
| Key                              | Wrapped by Windows DPAPI, or by a master password (scrypt → AES-256-GCM) | —                                         |
| Someone copies the file          | Cannot read it                                                           | Not applicable                            |
| Someone uses the PC with Arca on | The data is already decrypted in memory                                  | Needs the PIN (5 tries, then a 30 s wait) |

The keystore (`keystore.json`) has three modes: `os` (DPAPI, with app-specific entropy),
`password` (scrypt N=2^17 + AES-256-GCM) and `none` (only when the OS offers no
protection; the UI warns). Switching modes only re-wraps the data key. The key is wiped
from memory (`zeroize`) when the app closes.

Backups: a JSON dump of every table (blobs in base64), gzip-compressed and encrypted with
AES-256-GCM under a key derived with scrypt (N=2^17) from the backup password. Format:
`ARCABK01` | header length | JSON header (salt, nonce, KDF parameters, schema version,
authenticated as AAD) | ciphertext | GCM tag. Restoring validates the password, format and
schema in an in-memory staging database first, saves the current state, then replaces
everything in one transaction with deferred foreign keys and a final
`foreign_key_check`. This computer's own settings (PIN and auto-lock, backup folder and schedule) are kept.

## 5. Risks

| Risk                                  | Mitigation                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| Rounding errors with decimals         | Integer cents; parsing text without floats                                         |
| Drifting balances                     | Balances derived from movements, never stored                                      |
| Half-done transfer if something fails | One SQLite transaction; atomicity test with an injected failure                    |
| Counting savings twice                | Pots are virtual and separate from accounts                                        |
| Data loss from a forgotten password   | Windows protection by default; clear warning; encrypted backups                    |
| Corruption when restoring             | Staging validation, safety copy, single transaction, foreign key check             |
| Duplicated recurring movements        | Idempotent catch-up that advances `next_due_date` in the same transaction          |
| Month-end dates (31 → February)       | Recurrences anchored to the original day, clamped to the month's last day          |
| Injection through IPC / XSS           | Typed parsing and validation in Rust, single command, CSP, React escaping          |
| No OS key protection available        | Detected (`osWeak`) and a master password is recommended                           |
| CSV files in many formats             | Delimiter, encoding (UTF-8/Windows-1252) and date detection, preview before import |
| WebView2 missing on old Windows       | Preinstalled on Windows 10/11; the installer can bootstrap it                      |

## 6. Phases

1. **Foundations**: scaffold, encrypted database, migrations, keystore, validated IPC.
2. **MVP**: accounts, movements, categories, transfers, adjustments, budgets, emergency
   fund, dashboard, encrypted backups, onboarding, security settings.
3. **Secondary modules**: savings goals, debts, bills and subscriptions with a calendar,
   recurring movements, reports (CSV/PDF), CSV import/export, attachments.
4. **Quality and distribution**: E2E, CI, NSIS installer, documentation.
5. **Migration to Tauri**: the engine was ported from the Electron main process to Rust
   with its whole test suite, and Electron was replaced by the Tauri shell.

All phases are implemented. The tests that verify them are described in the
[README](../README.md#tests).
