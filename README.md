# Arca

![Node.js 24 LTS](https://img.shields.io/badge/Node.js-24%20LTS-339933?logo=nodedotjs&logoColor=white)
![Language TypeScript](https://img.shields.io/badge/Language-TypeScript-3178C6?logo=typescript&logoColor=white)
![Desktop Electron](https://img.shields.io/badge/Desktop-Electron-47848F?logo=electron&logoColor=white)

Aplicación de escritorio para Windows para llevar las finanzas personales: cuentas,
movimientos, presupuestos, fondo de emergencia, objetivos de ahorro, deudas, facturas e
informes. Todo funciona sin conexión y los datos se guardan cifrados en el propio equipo

- Sin cuentas en la nube, sin telemetría y sin servicios externos: no sale ningún dato del
  ordenador
- No guarda credenciales bancarias. Los movimientos se apuntan a mano o se importan desde
  un CSV
- En español, con euros y formato es-ES (`1.234,56 €`)

## Instalación (usuarias)

1. Descarga `Arca-Setup-<versión>.exe`. Se genera en GitHub Actions: abre la pestaña
   **Actions**, entra en la última ejecución de **CI** y descarga el artefacto
   **Arca-Setup-windows**
2. Ejecuta el instalador. No necesita permisos de administrador: se instala solo para el
   usuario actual y permite elegir la carpeta
3. El instalador no está firmado digitalmente, así que Windows SmartScreen puede mostrar
   «Windows protegió su PC». Pulsa **Más información** y después **Ejecutar de todas
   formas**

Al abrir Arca por primera vez, un asistente de 8 pasos ayuda a configurarla: bienvenida,
moneda, cuentas y saldos, ingresos habituales, gastos esenciales, un objetivo de ahorro,
fondo de emergencia y copias de seguridad. Todos los pasos se pueden saltar y cambiar después en **Ajustes**

Atajos de teclado: **N** apunta un gasto, **I** un ingreso y **T** una transferencia;
**Intro** guarda

### Dónde están los datos

`%APPDATA%\Arca\data\`:

| Fichero o carpeta     | Contenido                                                     |
| --------------------- | ------------------------------------------------------------- |
| `arca.db`             | Base de datos SQLite cifrada (movimientos, adjuntos, ajustes) |
| `keystore.json`       | Clave de la base de datos, protegida por Windows o contraseña |
| `antes-de-restaurar\` | Copia automática del estado anterior a cada restauración      |

Al desinstalar no se borran los datos. Para eliminarlos, borra esa carpeta a mano

### Actualizar a una versión nueva

No hay actualizaciones automáticas, porque requieren conectarse a un servidor externo. Para actualizar, instala el nuevo `Arca-Setup-<versión>.exe` encima del anterior; los
datos se conservan. Antes, conviene hacer una copia de seguridad desde **Ajustes → Copias
de seguridad**

## Seguridad y privacidad

Arca distingue dos protecciones que a menudo se confunden:

|                               | Cifrado de los datos                                   | Bloqueo de pantalla con PIN                |
| ----------------------------- | ------------------------------------------------------ | ------------------------------------------ |
| Qué protege                   | El fichero `arca.db` y las copias de seguridad         | Lo que se ve en pantalla                   |
| Cómo                          | SQLite3MultipleCiphers con clave aleatoria de 256 bits | Oculta la interfaz hasta introducir el PIN |
| Si alguien copia el fichero   | No puede leerlo                                        | No protege nada                            |
| Si alguien usa el PC con Arca | Los datos ya están descifrados en memoria              | Tiene que conocer el PIN                   |

La clave de la base de datos se puede proteger de dos formas (en **Ajustes → Seguridad**):

- **Protegida por Windows** (recomendada): Windows guarda la clave ligada a tu usuario
  (DPAPI vía `safeStorage` de Electron). Arca se abre sin pedir nada, pero otro usuario
  del PC o alguien que se lleve el fichero no puede abrirla
- **Contraseña maestra**: la clave se cifra con AES-256-GCM a partir de tu contraseña
  (scrypt). Hay que escribirla cada vez que se abre Arca. **Si se olvida, los datos no se
  pueden recuperar**, salvo con una copia de seguridad y su contraseña

Si Windows no puede proteger la clave, Arca la guarda junto a la base de datos (que sigue
cifrada) y muestra un aviso en **Ajustes → Seguridad** recomendando una contraseña
maestra

Las **copias de seguridad** (`.arcabackup`) se cifran con su propia contraseña (scrypt +
AES-256-GCM). Se pueden hacer a mano o automáticamente en una carpeta elegida, por ejemplo
una unidad USB. Al restaurar se comprueba la contraseña y el formato antes de tocar nada,
y el estado anterior se guarda en `antes-de-restaurar\`

Toda la criptografía usa `node:crypto` y SQLite3MultipleCiphers; no hay algoritmos
propios. Los detalles del endurecimiento de Electron (sandbox, aislamiento de contexto,
CSP, validación de IPC) están en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#4-seguridad)

## Desarrollo

Requisitos: Node.js 24 LTS y pnpm 10 (`corepack enable` lo activa con la versión
fijada en `package.json`)

```bash
pnpm install
```

```bash
pnpm dev
```

`pnpm dev` abre Arca con recarga en caliente. Los datos de desarrollo se guardan en la
carpeta de datos de usuario habitual de Electron. Para usar otra carpeta, define
`ARCA_USER_DATA_DIR`:

```bash
ARCA_USER_DATA_DIR=./.datos-dev pnpm dev
```

| Comando            | Qué hace                                                       |
| ------------------ | -------------------------------------------------------------- |
| `pnpm dev`         | Arranca la app en modo desarrollo                              |
| `pnpm build`       | Compila main, preload y renderer en `out/`                     |
| `pnpm lint`        | ESLint sin avisos permitidos                                   |
| `pnpm format`      | Formatea con Prettier (`pnpm format:check` solo comprueba)     |
| `pnpm typecheck`   | TypeScript estricto para main/preload y para el renderer       |
| `pnpm test`        | Pruebas unitarias y de integración (Vitest)                    |
| `pnpm test:e2e`    | Compila y ejecuta las pruebas E2E sobre Electron (Playwright)  |
| `pnpm dist:win`    | Genera el instalador de Windows en `dist/`                     |
| `pnpm dist:dir`    | Genera la app empaquetada sin instalador (para inspeccionarla) |
| `pnpm db:generate` | Genera una migración SQL a partir del esquema Drizzle          |

### Estructura

```
src/
  shared/     dinero en céntimos, fechas, contratos IPC (Zod), errores
  main/       proceso principal: seguridad, sesión cifrada, módulos financieros, IPC
  preload/    puente mínimo: una función por canal permitido
  renderer/   interfaz React (features/<módulo>, components/ui, lib)
tests/
  unit/       Vitest: dominio, servicios, cifrado, copias, CSV, IPC
  e2e/        Playwright: flujos completos sobre la app compilada
docs/
  ARCHITECTURE.md
```

La lógica financiera vive en el proceso principal (`src/main/modules/*/domain.ts` y
`service.ts`), nunca en componentes de React. Los importes se manejan siempre como
céntimos enteros y las operaciones que tocan varias filas van en una transacción SQLite

### Migraciones

Las migraciones son ficheros SQL en `src/main/core/db/migrations/` y se aplican al abrir la
base de datos, en orden y dentro de una transacción. `PRAGMA user_version` guarda la
última aplicada. Para cambiar el esquema: edita `src/main/core/db/schema.ts`, ejecuta
`pnpm db:generate` y revisa el SQL generado

## Pruebas

```bash
pnpm test
```

```bash
pnpm test:e2e
```

- **Vitest** cubre las reglas financieras (presupuestos heredados, reparto de pagos de
  deudas, fondo de emergencia sin doble cómputo, recurrencias a fin de mes), los servicios
  contra una base de datos SQLite real, el keystore, el formato de copias, el CSV y la
  validación de IPC
- **Playwright** arranca la app compilada en una carpeta de datos temporal y recorre:
  el asistente inicial; apuntar, buscar, editar y borrar movimientos; transferencias que
  no cuentan como ingreso ni gasto; ajustes de saldo; alertas de presupuesto; fondo de
  emergencia y objetivos; facturas; pagos de deudas; importación y exportación CSV;
  adjuntos; informes en CSV y PDF; contraseña maestra y PIN; copia de seguridad y
  restauración; y todas las páginas en modo claro y oscuro sin errores de consola

En Linux sin pantalla, las pruebas E2E necesitan un servidor X virtual:

```bash
xvfb-run -a pnpm test:e2e
```

Si se ejecutan como root (por ejemplo, en un contenedor), las pruebas añaden
`ARCA_E2E_NO_SANDBOX=1`, porque Chromium no admite el sandbox como root. La app solo
respeta esa variable sin empaquetar; el instalador siempre activa el sandbox

## Distribución

El instalador se genera con electron-builder (NSIS, x64), configurado en
`electron-builder.yml`

- **En GitHub Actions**: cada push ejecuta el workflow `CI`. El job de Ubuntu pasa lint,
  formato, tipos, pruebas unitarias, build y E2E. Después, el job de Windows vuelve a pasar
  las pruebas unitarias (así valida el módulo nativo de SQLite cifrado en Windows), genera
  el instalador y lo publica como artefacto **Arca-Setup-windows**
- **En un PC con Windows**:

  ```bash
  pnpm install
  ```

  ```bash
  pnpm dist:win
  ```

  El resultado queda en `dist\Arca-Setup-<versión>.exe`

Generarlo desde Linux o macOS requiere Wine; es más fiable usar Windows o el job de CI

Para publicar una versión nueva, sube `version` en `package.json` y descarga el artefacto
del CI. Para que SmartScreen no muestre el aviso, el instalador tiene que firmarse con un
certificado de firma de código (configurable en `electron-builder.yml`, sección `win`)
