mod common;

use std::path::PathBuf;

use common::*;
use serde_json::{json, Value};

const BANK_FILE: &str = "Fecha;Concepto;Importe;Categoría\n\
01/06/2024;Nómina junio;1.850,00;Nómina\n\
03/06/2024;Mercadona;-45,30;supermercado\n\
04/06/2024;Fecha mala;-1;\n\
32/06/2024;Error;-1;\n\
05/06/2024;Sin importe;;\n\
06/06/2024;\"Cena; amigos\";-60;";

fn write_file(t: &TestApp, name: &str, bytes: &[u8]) -> PathBuf {
    let path = t.dir.path().join(name);
    std::fs::write(&path, bytes).unwrap();
    path
}

/// Picks a CSV file through the (scripted) open dialog and returns the preview.
fn pick(t: &TestApp, name: &str, content: &[u8]) -> Value {
    let path = write_file(t, name, content);
    t.answer(&[&path]);
    t.ok("csv.pickImport", Value::Null)
}

fn import(token: &Value, account: i64, mapping: Value, date_format: &str, skip_duplicates: bool) -> Value {
    json!({ "token": token, "accountId": account, "mapping": mapping, "dateFormat": date_format,
            "hasHeader": true, "skipDuplicates": skip_duplicates })
}

#[test]
fn imports_valid_rows_reports_errors_and_skips_duplicates() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 0));
    let preview = pick(&t, "banco.csv", BANK_FILE.as_bytes());
    assert_eq!(preview["fileName"], "banco.csv");
    assert_matches(&preview["suggestedMapping"], json!({ "date": 0, "description": 1, "amount": 2, "category": 3 }));
    let mapping = json!({ "date": 0, "description": 1, "amount": 2, "income": null, "expense": null,
                          "category": 3, "notes": null });
    let res = t.ok("csv.import", import(&preview["token"], a, mapping.clone(), "dmy", true));
    assert_eq!(res["imported"], 4);
    let rows: Vec<i64> = res["errors"].as_array().unwrap().iter().map(|e| e["row"].as_i64().unwrap()).collect();
    assert_eq!(rows, [5, 6]);
    assert_eq!(t.balance(a), 185000 - 4530 - 100 - 6000);
    let merc = t.ok("transactions.list", json!({ "search": "Mercadona", "limit": 5, "offset": 0 }))["items"][0].clone();
    assert_eq!(merc["categoryName"], "Supermercado");

    let again = pick(&t, "banco.csv", BANK_FILE.as_bytes());
    let res2 = t.ok("csv.import", import(&again["token"], a, mapping.clone(), "dmy", true));
    assert_matches(&res2, json!({ "imported": 0, "skippedDuplicates": 4 }));
    let (_, m) = t.err("csv.import", import(&again["token"], a, mapping, "dmy", true));
    assert!(m.contains("vuelve a seleccionarlo"), "{m}");
}

#[test]
fn windows_1252_files_and_separate_debit_credit_columns() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 0));
    // "Café" encoded in Windows-1252 (0xE9), as some Spanish banks export.
    let mut content = b"Fecha,Concepto,Cargo,Abono\n2024-06-01,Luz,50.20,\n2024-06-02,Caf".to_vec();
    content.extend_from_slice(&[0xE9]);
    content.extend_from_slice(b",,15\n");
    let p = pick(&t, "x.csv", &content);
    let mapping = json!({ "date": 0, "description": 1, "amount": null, "expense": 2, "income": 3,
                          "category": null, "notes": null });
    t.ok("csv.import", import(&p["token"], a, mapping, "ymd", false));
    assert_eq!(t.balance(a), -5020 + 1500);
    assert_eq!(t.ok("transactions.list", json!({ "search": "Café", "limit": 5, "offset": 0 }))["total"], 1);
}

#[test]
fn cancelled_or_oversized_imports() {
    let t = TestApp::new();
    t.answer(&[]);
    assert_eq!(t.ok("csv.pickImport", Value::Null), Value::Null);
    let big = write_file(&t, "big.csv", &vec![b'a'; 20 * 1024 * 1024 + 1]);
    t.answer(&[&big]);
    let (_, m) = t.err("csv.pickImport", Value::Null);
    assert!(m.contains("20 MB"), "{m}");
}

#[test]
fn exports_movements_in_spanish_format() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 1000));
    t.expense_on(a, 1234, Some("Supermercado"), "2024-06-03");
    let target = t.dir.path().join("movimientos.csv");
    t.answer(&[&target]);
    let res = t.ok("csv.exportTransactions", json!({}));
    assert_eq!(res["count"], 2);
    let csv = std::fs::read_to_string(&target).unwrap();
    assert!(csv.contains("03/06/2024;Gasto;Supermercado;Banco;Gasto;-12,34;"), "{csv}");
    assert_eq!(csv.split("\r\n").next().unwrap(), "\u{feff}Fecha;Descripción;Categoría;Cuenta;Tipo;Importe;Notas");
    // Cancelling the save dialog writes nothing.
    t.answer(&[]);
    assert_eq!(t.ok("csv.exportTransactions", json!({})), Value::Null);
}

#[test]
fn reports_by_month_previous_period_and_categories() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 100000));
    t.income_on(a, 200000, "2024-03-01");
    t.expense_on(a, 50000, Some("Alquiler o hipoteca"), "2024-03-02");
    t.income_on(a, 200000, "2024-05-01");
    t.expense_on(a, 50000, Some("Alquiler o hipoteca"), "2024-05-02");
    t.expense_on(a, 30000, Some("Supermercado"), "2024-06-03");
    let r = t.ok("reports.overview", json!({ "from": "2024-04", "to": "2024-06" }));
    let months: Vec<Value> = r["months"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| json!([m["month"], m["incomeCents"], m["expenseCents"]]))
        .collect();
    assert_eq!(months, [json!(["2024-04", 0, 0]), json!(["2024-05", 200000, 50000]), json!(["2024-06", 0, 30000])]);
    assert_eq!(
        r["totals"],
        json!({ "incomeCents": 200000, "expenseCents": 80000, "netCents": 120000, "savingsRate": 0.6 })
    );
    assert_matches(
        &r["previous"],
        json!({ "from": "2024-01", "to": "2024-03", "incomeCents": 200000, "expenseCents": 50000 }),
    );
    let categories: Vec<Value> = r["categories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| json!([c["name"], c["amountCents"], c["share"], c["previousCents"]]))
        .collect();
    assert_eq!(categories, [json!(["Vivienda", 50000, 0.625, 50000]), json!(["Alimentación", 30000, 0.375, 0])]);
    assert_eq!(r["netWorth"].as_array().unwrap().last().unwrap()["netWorthCents"], 100000 + 400000 - 130000);

    // The CSV export uses the same rows.
    let target = t.dir.path().join("informe.csv");
    t.answer(&[&target]);
    t.ok("reports.exportCsv", json!({ "from": "2024-04", "to": "2024-06" }));
    let csv = std::fs::read_to_string(&target).unwrap();
    let lines: Vec<&str> = csv.split("\r\n").collect();
    assert_eq!(lines[0], "\u{feff}Mes;Ingresos;Gastos;Ahorro;Tasa de ahorro;Patrimonio neto");
    assert_eq!(lines[4], "Total;2000,00;800,00;1200,00;60,0 %;");
}

#[test]
fn pdf_export_goes_through_the_save_dialog() {
    let t = TestApp::new();
    let target = t.dir.path().join("informe.pdf");
    t.answer(&[&target]);
    let res = t.ok("reports.exportPdf", json!({ "suggestedName": "Informe 2024/06" }));
    assert_eq!(res["file"], target.to_string_lossy().as_ref());
    assert!(std::fs::read(&target).unwrap().starts_with(b"%PDF"));
    let (_, _) = t.err("reports.exportPdf", json!({ "suggestedName": "" }));
}

#[test]
fn attachments_are_stored_listed_opened_and_deleted() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 1000));
    let tx = id(&t.expense(a, 100, None)["transaction"]);

    let pdf = write_file(&t, "ticket.PDF", b"%PDF-1.4");
    t.answer(&[&pdf]);
    let list = t.ok("attachments.add", json!({ "transactionId": tx }));
    assert_matches(&list[0], json!({ "fileName": "ticket.PDF", "mimeType": "application/pdf", "sizeBytes": 8 }));
    assert_eq!(t.ok("transactions.get", json!({ "id": tx }))["attachmentCount"], 1);

    let exe = write_file(&t, "virus.exe", b"x");
    t.answer(&[&exe]);
    let (_, m) = t.err("attachments.add", json!({ "transactionId": tx }));
    assert!(m.contains("no es un tipo"), "{m}");
    let big = write_file(&t, "g.png", &vec![0u8; 10 * 1024 * 1024 + 1]);
    t.answer(&[&big]);
    let (_, m) = t.err("attachments.add", json!({ "transactionId": tx }));
    assert!(m.contains("10 MB"), "{m}");

    let attachment = id(&list[0]);
    t.ok("attachments.open", json!({ "id": attachment }));
    let opened = t.platform.opened.lock().unwrap().last().unwrap().clone();
    assert_eq!(std::fs::read(&opened).unwrap(), b"%PDF-1.4");
    let copy = t.dir.path().join("copia.pdf");
    t.answer(&[&copy]);
    t.ok("attachments.saveAs", json!({ "id": attachment }));
    assert_eq!(std::fs::read(&copy).unwrap(), b"%PDF-1.4");

    t.ok("transactions.delete", json!({ "id": tx }));
    let (_, m) = t.err("attachments.open", json!({ "id": attachment }));
    assert!(m.contains("adjunto"), "{m}");
    // Temporary copies are removed on shutdown.
    t.app.shutdown();
    assert!(!opened.exists());
}
