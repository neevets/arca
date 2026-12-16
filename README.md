# Arca

A Windows desktop app for personal finance: accounts, movements, budgets, emergency fund,
savings goals, debts, bills and reports. It works fully offline and keeps the data
encrypted on the computer itself.

- No cloud accounts, no telemetry and no external services: no data leaves the computer.
- It never stores bank credentials. Movements are entered by hand or imported from CSV.
- The interface is in Spanish, with euros and es-ES formatting (`1.234,56 €`).

Built with [Tauri 2](https://tauri.app): a Rust engine (`crates/core`), a thin desktop
shell (`src-tauri`) and a React frontend (`src`).

## Installing (end users)

1. Download `Arca_<version>_x64-setup.exe`: open the **Actions** tab, pick the latest **CI**
   run and download the **Arca-Setup-windows** artifact.
2. Run the installer. It needs no administrator rights: it installs for the current user.
3. The installer is not code-signed yet, so Windows SmartScreen may show "Windows protected
   your PC". Click **More info**, then **Run anyway**.

The first launch opens an 8-step onboarding (name, currency, accounts and balances, usual
income, essential expenses, a savings goal, emergency fund and backups). Every step can be
skipped and changed later in **Ajustes**.

Keyboard shortcuts: **N** records an expense, **I** an income, **T** a transfer; **Enter**
saves.

### Where the data lives

`%APPDATA%\es.arca.finanzas\`:

| File or folder        | Contents                                                       |
| --------------------- | -------------------------------------------------------------- |
| `arca.db`             | Encrypted SQLite database (movements, attachments, settings)   |
| `keystore.json`       | The database key, protected by Windows or by a master password |
| `antes-de-restaurar\` | Automatic copy of the previous state before each restore       |

Uninstalling keeps the data. To remove it, delete that folder by hand.

### Updating

There are no automatic updates: they would have to contact an update server, which the
"no external services" rule excludes. To update, install the new setup over the old one;
the data is kept. Making a backup first from **Ajustes → Copias de
seguridad** is recommended.

## Security and privacy

Arca keeps two protections apart that are easy to confuse:

|                               | Data encryption                         | PIN screen lock                   |
| ----------------------------- | --------------------------------------- | --------------------------------- |
| Protects                      | `arca.db` and the backup files          | What is on the screen             |
| How                           | SQLCipher with a random 256-bit key     | Hides the interface until the PIN |
| Someone copies the file       | Cannot read it                          | Offers no protection              |
| Someone uses the PC with Arca | The data is already decrypted in memory | Needs to know the PIN             |

The database key can be protected in two ways (**Ajustes → Seguridad**):

- **Protected by Windows** (default): DPAPI ties the key to the Windows user. Arca opens
  without asking anything, but another user of the PC, or someone who takes the file away,
  cannot open it.
- **Master password**: the key is wrapped with AES-256-GCM using a key derived from the
  password with scrypt. It is asked every time Arca opens. **If it is forgotten the data
  cannot be recovered**, except from a backup and its password.

If the operating system offers no protection, the key is stored next to the (still
encrypted) database and **Ajustes → Seguridad** recommends a master password.

**Backups** (`.arcabackup`) are encrypted with their own password (scrypt + AES-256-GCM).
They can be made by hand or automatically into a chosen folder, such as a USB drive.
Restoring checks the password and the format before touching anything, and saves the
previous state in `antes-de-restaurar\`.

All cryptography comes from established libraries (SQLCipher, RustCrypto's `aes-gcm` and
`scrypt`, Windows DPAPI); nothing is hand-rolled. The desktop hardening (CSP, a single IPC
command, capabilities, navigation lock, input validation) is described in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#4-security).

## Development

Requirements: Rust (stable), Node.js 22+ and pnpm 10 (`corepack enable` picks the version
pinned in `package.json`). On Windows, the WebView2 runtime (preinstalled on Windows 10/11)
and the MSVC build tools; on Linux, the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) (WebKitGTK).

```bash
pnpm install
```

```bash
pnpm dev
```

`pnpm dev` opens Arca with hot reload of the frontend. Development data goes to the usual
app data folder.

| Command          | What it does                                                          |
| ---------------- | --------------------------------------------------------------------- |
| `pnpm dev`       | Runs the desktop app in development mode                              |
| `pnpm build`     | Builds the Windows installer (NSIS) into `target/release/bundle/nsis` |
| `pnpm build:web` | Builds only the frontend into `dist/`                                 |
| `pnpm lint`      | ESLint, no warnings allowed                                           |
| `pnpm format`    | Prettier (`pnpm format:check` only checks)                            |
| `pnpm typecheck` | Strict TypeScript                                                     |
| `pnpm test`      | Frontend unit tests (Vitest)                                          |
| `pnpm test:rust` | Engine and shell tests (`cargo test --workspace`)                     |
| `pnpm test:e2e`  | Builds the frontend and the E2E bridge, then runs Playwright          |

### Layout

```
crates/core/       the engine (pure Rust, no GUI): storage, crypto, finance rules, IPC dispatcher
  migrations/      SQL migrations, applied in order (PRAGMA user_version)
  src/modules/     one module per feature: accounts, transactions, budgets, pots, debts…
  tests/           integration tests that drive the real dispatcher
src-tauri/         the desktop shell: window, `rpc` command, DPAPI, dialogs, PDF printing
src/               the React frontend (features/<module>, components, lib)
  shared/          money in cents, dates, typed IPC contracts
tests/
  unit/            Vitest for the frontend helpers
  e2e/             Playwright: full user flows against the real engine
docs/ARCHITECTURE.md
```

The financial logic lives in the engine, never in React components. Amounts are always
integer cents, and every operation that touches several rows runs in one SQLite
transaction.

## Tests

```bash
pnpm test:rust
```

```bash
pnpm test
```

```bash
pnpm test:e2e
```

- **Rust** (`crates/core`): the finance rules (inherited budgets, debt payment split,
  emergency fund without double counting, month-end recurrences), every IPC channel
  end to end through the dispatcher with scripted native dialogs, the keystore modes,
  the backup format and restore, CSV import/export and validation of malformed input.
  On Windows it also checks the DPAPI round trip.
- **Playwright** drives the real UI against the real engine: onboarding; recording,
  searching, editing and deleting movements; transfers that are neither income nor
  expense; balance adjustments; budget alerts; emergency fund and goals; bills; debt
  payments; CSV import and export; attachments; reports to CSV and PDF; master password
  and PIN; backup and restore; and every page in light and dark mode with no console
  errors.

By default the E2E suite runs in Chromium through `arca-e2e-bridge`, a test-only binary
that serves `dist/` and answers IPC with the real engine. On Windows CI it also runs
against the real desktop build (`ARCA_E2E_APP=target\debug\arca.exe`, built with the
test-only `e2e` feature) through WebView2's DevTools protocol, which covers the shell's
CSP, capability, IPC and real PDF printing.

## Distribution

The installer is built by Tauri's bundler (NSIS, per-user, Spanish), configured in
`src-tauri/tauri.conf.json`.

- **GitHub Actions**: every push runs the `CI` workflow. The Linux job runs lint, format,
  types, clippy, all unit and integration tests and the E2E suite. The Windows job runs the
  Rust tests (including DPAPI), the E2E suite against the real desktop app, builds the
  installer and uploads it as the **Arca-Setup-windows** artifact.
- **On a Windows PC**: `pnpm install`, then `pnpm build`.

To publish a new version, bump `version` in `package.json`, `Cargo.toml` and
`src-tauri/tauri.conf.json`. To avoid the SmartScreen warning the installer must be signed
with a code-signing certificate (`bundle.windows` in `tauri.conf.json`).
