//! User-facing text produced by the backend (error messages, default descriptions, export
//! headers). The app's audience reads Spanish, so these strings are the only Spanish in the
//! Rust code; keeping them in one module makes that boundary explicit.

use crate::money::format_money;

// Generic -----------------------------------------------------------------------------------

pub const UNEXPECTED: &str = "Ha ocurrido un error inesperado. Inténtalo de nuevo.";
pub const INVALID_DATA: &str = "Datos no válidos.";
pub const INVALID_DATA_TO_SAVE: &str = "Los datos no son válidos para guardarse.";
pub const UPDATE_NOT_READY: &str = "No hay ninguna actualización lista para instalar.";
pub const UPDATE_FAILED: &str = "No se ha podido instalar la actualización. Inténtalo más tarde.";
pub const FORBIDDEN_ORIGIN: &str = "Origen no permitido.";

pub fn not_found(what: &str) -> String {
    format!("No se ha encontrado {what}.")
}

// Field validation --------------------------------------------------------------------------

pub const NAME_REQUIRED: &str = "El nombre es obligatorio.";
pub const NAME_TOO_LONG: &str = "El nombre es demasiado largo.";
pub const DESCRIPTION_TOO_LONG: &str = "La descripción es demasiado larga.";
pub const NOTES_TOO_LONG: &str = "Las notas son demasiado largas.";
pub const TEXT_TOO_LONG: &str = "El texto es demasiado largo.";
pub const AMOUNT_POSITIVE: &str = "El importe debe ser mayor que cero.";
pub const AMOUNT_NOT_ZERO: &str = "El importe no puede ser cero.";
pub const AMOUNT_OUT_OF_RANGE: &str = "El importe no es válido.";
pub const INVALID_DATE: &str = "Fecha no válida.";
pub const INVALID_MONTH: &str = "Mes no válido.";
pub const INVALID_NUMBER: &str = "Número no válido.";
pub const INVALID_OPTION: &str = "Opción no válida.";
pub const DIFFERENT_ACCOUNTS: &str = "Elige dos cuentas distintas.";
pub const END_AFTER_START: &str = "La fecha de fin debe ser posterior al inicio.";
pub const RANGE_ORDER: &str = "El inicio debe ser anterior al final.";
pub const AMOUNT_COLUMN_REQUIRED: &str = "Indica la columna del importe.";
pub const PIN_FORMAT: &str = "El PIN debe tener entre 4 y 8 cifras.";

pub fn min_length(n: usize) -> String {
    format!("Debe tener al menos {n} caracteres.")
}

// Session and security ----------------------------------------------------------------------

pub const ENTER_PASSWORD: &str = "Introduce tu contraseña para abrir Arca.";
pub const ENTER_CURRENT_PASSWORD: &str = "Introduce tu contraseña actual.";
pub const CANNOT_DECRYPT_DB: &str = "No se ha podido descifrar la base de datos.";
pub const WRONG_PASSWORD_OR_DAMAGED: &str = "La contraseña no es correcta o el archivo está dañado.";
pub const OS_CANNOT_UNWRAP: &str =
    "El sistema no permite descifrar la clave de tus datos. Restaura una copia de seguridad.";
pub const DB_WITHOUT_KEY: &str = "Se ha encontrado una base de datos sin su clave de cifrado. Restaura una copia de seguridad o contacta con soporte.";
pub const KEYSTORE_MISSING: &str = "No se encuentra la clave de cifrado.";
pub const KEYSTORE_DAMAGED: &str = "El archivo con la clave de cifrado está dañado.";
pub const NEWER_SCHEMA: &str = "La base de datos pertenece a una versión más reciente de Arca.";

pub fn too_many_pin_attempts(seconds: u64) -> String {
    format!("Demasiados intentos. Espera {seconds} segundos.")
}

// Accounts ----------------------------------------------------------------------------------

pub const OPENING_BALANCE: &str = "Saldo inicial";
pub const ACCOUNT_HAS_MOVEMENTS: &str =
    "Esta cuenta tiene movimientos. Puedes archivarla para ocultarla sin perder el historial.";
pub const ACCOUNT_IN_USE: &str =
    "Esta cuenta se usa en facturas o movimientos recurrentes. Cámbialos antes de borrarla.";
pub const BALANCE_ALREADY_SET: &str = "El saldo ya es ese: no hace falta ningún ajuste.";

pub fn account_archived(name: &str) -> String {
    format!("La cuenta «{name}» está archivada.")
}

pub fn adjustment_label(reason: &str) -> &'static str {
    match reason {
        "loss" => "Ajuste por pérdida",
        "theft" => "Ajuste por robo",
        "error" => "Corrección de saldo",
        _ => "Ajuste de saldo",
    }
}

// Categories --------------------------------------------------------------------------------

pub const CATEGORY_HAS_MOVEMENTS: &str =
    "Esta categoría tiene movimientos. Puedes archivarla para que no aparezca al registrar gastos.";
pub const CATEGORY_HAS_CHILDREN: &str = "Borra o mueve primero sus subcategorías.";
pub const CATEGORY_PARENT_HAS_CHILDREN: &str = "Una categoría con subcategorías no puede ser a su vez subcategoría.";
pub const CATEGORY_SELF_PARENT: &str = "Una categoría no puede ser subcategoría de sí misma.";
pub const CATEGORY_ONE_LEVEL: &str = "Solo se admite un nivel de subcategorías.";
pub const CATEGORY_PARENT_KIND: &str = "La categoría principal debe ser del mismo tipo.";
pub const UNCATEGORIZED: &str = "Sin categoría";

pub fn category_archived(name: &str) -> String {
    format!("La categoría «{name}» está archivada.")
}

pub fn category_wrong_kind(name: &str, wanted_expense: bool) -> String {
    if wanted_expense {
        format!("«{name}» es una categoría de ingresos.")
    } else {
        format!("«{name}» es una categoría de gastos.")
    }
}

// Transactions ------------------------------------------------------------------------------

pub const NOT_INCOME_OR_EXPENSE: &str = "Este movimiento no es un ingreso ni un gasto y no se puede editar así.";
pub const IS_DEBT_PAYMENT: &str = "Este movimiento es el pago de una deuda. Modifícalo desde la sección Deudas.";

pub fn transfer_description(from: &str, to: &str) -> String {
    format!("Transferencia de {from} a {to}")
}

// Budgets -----------------------------------------------------------------------------------

pub const BUDGET_TOP_LEVEL_ONLY: &str = "Los presupuestos se definen sobre categorías principales de gasto.";

// Pots --------------------------------------------------------------------------------------

pub const EMERGENCY_FUND_NAME: &str = "Fondo de emergencia";
pub const GOAL_ARCHIVED: &str = "Este objetivo está archivado.";
pub const GOAL_RELEASED_ON_ARCHIVE: &str = "Liberado al archivar el objetivo";
pub const NOTHING_AVAILABLE_TO_RESERVE: &str =
    "No tienes dinero disponible para apartar. Revisa los saldos de tus cuentas.";
pub const CANNOT_UNDO_WITHDRAWAL: &str = "No hay dinero disponible suficiente para deshacer esta retirada.";
pub const POT_WOULD_GO_NEGATIVE: &str = "No se puede borrar: el apartado quedaría en negativo.";
pub const EMERGENCY_OPENING_NOTE: &str = "Saldo inicial del fondo";

pub fn only_available_to_reserve(cents: i64) -> String {
    format!("Solo tienes {} disponibles para apartar.", format_money(cents))
}

pub fn only_reserved_here(cents: i64) -> String {
    format!("Solo hay {} apartados aquí.", format_money(cents))
}

// Recurring and debts -----------------------------------------------------------------------

pub const BILL_MUST_BE_EXPENSE: &str = "Una factura siempre es un gasto.";
pub const RECURRING_FINISHED: &str = "Este pago recurrente ya ha finalizado.";
pub const DEBT_PAID_OFF: &str = "Esta deuda ya está pagada.";
pub const INTEREST_ABOVE_PAYMENT: &str = "Los intereses no pueden superar el importe del pago.";

pub fn debt_initial_below_paid(paid_cents: i64) -> String {
    format!("Ya se han amortizado {}: el importe inicial no puede ser menor.", format_money(paid_cents))
}

pub fn payment_exceeds_outstanding(outstanding_cents: i64) -> String {
    format!(
        "El pago amortizaría más de lo pendiente ({} de capital). Ajusta el importe.",
        format_money(outstanding_cents)
    )
}

pub fn debt_payment_description(name: &str) -> String {
    format!("Pago: {name}")
}

// Files: CSV, attachments, reports ----------------------------------------------------------

pub const FILE_EMPTY: &str = "El archivo está vacío.";
pub const FILE_TOO_BIG_20MB: &str = "El archivo es demasiado grande (máximo 20 MB).";
pub const IMPORT_FILE_GONE: &str = "el archivo a importar (vuelve a seleccionarlo)";
pub const INVALID_AMOUNT_OR_ZERO: &str = "Importe no válido o cero.";
pub const NO_APP_TO_OPEN: &str = "No hay ninguna aplicación para abrir este archivo.";
pub const PDF_NOT_SUPPORTED: &str = "No se puede generar el PDF en este equipo.";

pub fn too_many_rows(max: usize) -> String {
    format!("El archivo tiene demasiadas filas (máximo {max}).")
}

pub fn invalid_date_value(value: &str) -> String {
    format!("Fecha no válida: «{value}»")
}

pub fn attachment_type_not_allowed(name: &str) -> String {
    format!("«{name}» no es un tipo de archivo admitido (PDF, imagen o texto).")
}

pub fn attachment_too_big(name: &str) -> String {
    format!("«{name}» ocupa más de 10 MB.")
}

pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "opening" => "Saldo inicial",
        "income" => "Ingreso",
        "expense" => "Gasto",
        "transfer" => "Transferencia",
        _ => "Ajuste",
    }
}

pub const TRANSACTIONS_CSV_HEADER: [&str; 7] =
    ["Fecha", "Descripción", "Categoría", "Cuenta", "Tipo", "Importe", "Notas"];
pub const REPORT_MONTHS_HEADER: [&str; 6] =
    ["Mes", "Ingresos", "Gastos", "Ahorro", "Tasa de ahorro", "Patrimonio neto"];
pub const REPORT_CATEGORIES_HEADER: [&str; 4] = ["Categoría", "Gasto", "% del total", "Periodo anterior"];
pub const TOTAL: &str = "Total";

const MONTH_NAMES: [&str; 12] = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
];

/// "2024-06" → "Junio de 2024".
pub fn month_name(month: &str) -> String {
    let (year, m) = month.split_once('-').unwrap_or((month, "01"));
    let index = m.parse::<usize>().unwrap_or(1).clamp(1, 12) - 1;
    let name = MONTH_NAMES[index];
    let mut chars = name.chars();
    let first = chars.next().map(|c| c.to_uppercase().collect::<String>()).unwrap_or_default();
    format!("{first}{} de {year}", chars.as_str())
}

// Backups -----------------------------------------------------------------------------------

pub const NOT_A_BACKUP: &str = "El archivo no es una copia de seguridad de Arca.";
pub const BACKUP_DAMAGED: &str = "La copia de seguridad está dañada.";
pub const BACKUP_INVALID_FORMAT: &str = "La copia de seguridad no tiene un formato válido.";
pub const BACKUP_FROM_NEWER_APP: &str =
    "Esta copia se creó con una versión más reciente de Arca. Actualiza la aplicación para restaurarla.";
pub const BACKUP_INCONSISTENT: &str = "La copia contiene datos incoherentes y no se ha restaurado.";
pub const BACKUP_INCOMPATIBLE: &str = "No se ha podido restaurar la copia: los datos no son compatibles.";
pub const BACKUP_NEEDS_PASSWORD: &str = "Para las copias automáticas necesitas indicar una contraseña.";
pub const BACKUP_NEEDS_FOLDER: &str = "Elige primero la carpeta donde guardar las copias.";
pub const BACKUP_PASSWORD_REQUIRED: &str = "Indica una contraseña para cifrar la copia.";
pub const CLOUD_NOT_CONNECTED: &str = "Arca no está conectada a Google Drive.";
pub const BACKUP_DEFAULT_FOLDER: [&str; 2] = ["Arca", "Copias de seguridad"];
pub const SAFETY_COPY_FOLDER: &str = "antes-de-restaurar";

pub fn backup_password_too_short(min: usize) -> String {
    format!("La contraseña de la copia debe tener al menos {min} caracteres.")
}

pub fn auto_backup_failed(cause: &str) -> String {
    format!("No se pudo crear la copia automática: {cause}")
}

// Native dialog titles ------------------------------------------------------------------------

pub const DIALOG_BACKUP_FOLDER: &str = "Carpeta para las copias de seguridad";
pub const DIALOG_SAVE_BACKUP: &str = "Guardar copia de seguridad";
pub const DIALOG_RESTORE_BACKUP: &str = "Restaurar copia de seguridad";
pub const DIALOG_BACKUP_FILTER: &str = "Copia de Arca";
pub const DIALOG_ADD_ATTACHMENTS: &str = "Adjuntar archivos";
pub const DIALOG_ATTACHMENTS_FILTER: &str = "Tickets y documentos";
pub const DIALOG_SAVE_ATTACHMENT: &str = "Guardar adjunto";
pub const DIALOG_EXPORT_TRANSACTIONS: &str = "Exportar movimientos";
pub const DIALOG_IMPORT_CSV: &str = "Importar movimientos desde CSV";
pub const DIALOG_EXPORT_REPORT: &str = "Exportar informe";
pub const DIALOG_EXPORT_PDF: &str = "Exportar informe en PDF";
pub const DEFAULT_ATTACHMENT_NAME: &str = "adjunto";

pub fn transactions_file_name(date: &str) -> String {
    format!("movimientos-{date}.csv")
}

pub fn report_file_name(from: &str, to: &str) -> String {
    format!("informe-{from}-a-{to}.csv")
}

// Seed data -----------------------------------------------------------------------------------

pub struct SeedCategory {
    pub key: Option<&'static str>,
    pub name: &'static str,
    pub icon: &'static str,
    pub color: &'static str,
    pub essential: bool,
    pub children: &'static [&'static str],
}

const fn seed(
    key: Option<&'static str>,
    name: &'static str,
    icon: &'static str,
    color: &'static str,
    essential: bool,
    children: &'static [&'static str],
) -> SeedCategory {
    SeedCategory { key, name, icon, color, essential, children }
}

pub const EXPENSE_SEED: &[SeedCategory] = &[
    seed(Some("housing"), "Vivienda", "home", "blue", true, &["Alquiler o hipoteca", "Comunidad", "Reparaciones"]),
    seed(
        Some("utilities"),
        "Suministros",
        "zap",
        "amber",
        true,
        &["Electricidad", "Agua", "Gas", "Internet y teléfono"],
    ),
    seed(Some("food"), "Alimentación", "shopping-cart", "emerald", true, &["Supermercado", "Mercado"]),
    seed(
        Some("transport"),
        "Transporte",
        "car",
        "sky",
        true,
        &["Combustible", "Transporte público", "Mantenimiento del coche"],
    ),
    seed(Some("health"), "Salud", "heart-pulse", "red", true, &["Farmacia", "Médico y dentista"]),
    seed(Some("insurance"), "Seguros", "shield", "indigo", true, &[]),
    seed(Some("debts"), "Préstamos y deudas", "landmark", "slate", true, &[]),
    seed(
        None,
        "Restaurantes y ocio",
        "utensils",
        "orange",
        false,
        &["Restaurantes y cafeterías", "Ocio y cultura", "Viajes"],
    ),
    seed(None, "Compras", "shirt", "pink", false, &["Ropa y calzado", "Hogar", "Tecnología"]),
    seed(Some("subscriptions"), "Suscripciones", "film", "violet", false, &[]),
    seed(None, "Cuidado personal", "sparkles", "teal", false, &[]),
    seed(None, "Educación", "graduation-cap", "lime", false, &[]),
    seed(None, "Regalos y donaciones", "gift", "pink", false, &[]),
    seed(None, "Mascotas", "dog", "amber", false, &[]),
    seed(None, "Otros gastos", "tag", "slate", false, &[]),
];

pub const INCOME_SEED: &[SeedCategory] = &[
    seed(Some("salary"), "Nómina", "briefcase", "emerald", false, &[]),
    seed(None, "Pensión", "banknote", "teal", false, &[]),
    seed(None, "Ingresos extra", "sparkles", "lime", false, &[]),
    seed(None, "Intereses y rendimientos", "piggy-bank", "sky", false, &[]),
    seed(None, "Otros ingresos", "tag", "slate", false, &[]),
];
