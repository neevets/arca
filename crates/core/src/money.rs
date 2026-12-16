//! Money is always an integer number of cents (`i64`). Floating point is used only to compute
//! ratios that are displayed, never to store or add amounts.

/// About ten billion euros: far below `i64::MAX` and below JavaScript's safe integer range,
/// so amounts survive the trip through JSON to the UI unchanged.
pub const MAX_ABS_CENTS: i64 = 999_999_999_999;

pub fn is_cents(value: i64) -> bool {
    value.abs() <= MAX_ABS_CENTS
}

/// JavaScript's `Math.round`: halves round towards positive infinity. Used wherever the
/// previous implementation rounded, so results stay identical.
pub fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// Integer division rounded like `Math.round(a / b)` for `b > 0`.
pub fn div_round(a: i64, b: i64) -> i64 {
    debug_assert!(b > 0);
    // floor((2a + b) / 2b) == round-half-up of a / b, exact for integers.
    (2 * a + b).div_euclid(2 * b)
}

/// Parses what a person types into cents. Accepts "12", "12,5", "12,50", "1.234,56",
/// "1234.56", "-3,20" and "12 €". Returns `None` for anything else, including more than two
/// decimals.
pub fn parse_money(input: &str) -> Option<i64> {
    let lowered = input.trim().to_lowercase();
    let mut text: String = lowered.replace("eur", "").chars().filter(|c| !c.is_whitespace() && *c != '€').collect();
    if text.is_empty() {
        return None;
    }
    let mut negative = false;
    if let Some(rest) = text.strip_prefix('-').or_else(|| text.strip_prefix('−')) {
        negative = true;
        text = rest.to_string();
    } else if let Some(rest) = text.strip_prefix('+') {
        text = rest.to_string();
    }
    if text.is_empty() || !text.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ',') {
        return None;
    }

    let last_comma = text.rfind(',');
    let last_dot = text.rfind('.');
    let (integer_part, decimal_part): (String, String) = match (last_comma, last_dot) {
        (Some(c), Some(d)) => {
            let (decimal_sep, thousand_sep) = if c > d { (',', '.') } else { ('.', ',') };
            let idx = if c > d { c } else { d };
            let integer = &text[..idx];
            let decimal = &text[idx + 1..];
            if integer.contains(decimal_sep) || !valid_grouping(integer, thousand_sep) {
                return None;
            }
            (integer.replace(thousand_sep, ""), decimal.to_string())
        }
        (Some(c), None) => {
            if text.find(',') != Some(c) {
                return None;
            }
            (text[..c].to_string(), text[c + 1..].to_string())
        }
        (None, Some(d)) => {
            // In es-ES "1.234" means one thousand two hundred thirty-four; "12.5" is a decimal.
            if is_dot_grouped(&text) {
                (text.replace('.', ""), String::new())
            } else {
                if text.find('.') != Some(d) {
                    return None;
                }
                (text[..d].to_string(), text[d + 1..].to_string())
            }
        }
        (None, None) => (text.clone(), String::new()),
    };

    let integer_part = if integer_part.is_empty() { "0".to_string() } else { integer_part };
    if !integer_part.chars().all(|c| c.is_ascii_digit())
        || decimal_part.len() > 2
        || !decimal_part.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    if integer_part.len() > 15 {
        return None;
    }
    let euros: i64 = integer_part.parse().ok()?;
    let decimals: i64 = format!("{decimal_part:0<2}").parse().ok()?;
    let cents = euros.checked_mul(100)?.checked_add(decimals)?;
    if !is_cents(cents) {
        return None;
    }
    Some(if negative { -cents } else { cents })
}

/// `^\d{1,3}(\.\d{3})+$`
fn is_dot_grouped(text: &str) -> bool {
    grouped_with(text, '.')
}

fn grouped_with(text: &str, sep: char) -> bool {
    let groups: Vec<&str> = text.split(sep).collect();
    if groups.len() < 2 {
        return false;
    }
    let first = groups[0];
    !first.is_empty()
        && first.len() <= 3
        && first.chars().all(|c| c.is_ascii_digit())
        && groups[1..].iter().all(|g| g.len() == 3 && g.chars().all(|c| c.is_ascii_digit()))
}

fn valid_grouping(integer: &str, sep: char) -> bool {
    if !integer.contains(sep) {
        return integer.chars().all(|c| c.is_ascii_digit());
    }
    grouped_with(integer, sep)
}

/// Value to prefill an edit field and for CSV numbers: 123456 → "1234,56".
pub fn cents_to_input(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    format!("{sign}{},{:02}", abs / 100, abs % 100)
}

/// "1.234,56 €" (es-ES, always grouped). Used only inside user-facing messages.
pub fn format_money(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    let euros = (abs / 100).to_string();
    let mut grouped = String::new();
    for (i, ch) in euros.chars().enumerate() {
        if i > 0 && (euros.len() - i).is_multiple_of(3) {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    format!("{sign}{grouped},{:02}\u{a0}€", abs % 100)
}

/// Whole percentage (0–100+), rounded; 0 when the total is not positive.
pub fn percent_of(part: i64, total: i64) -> i64 {
    if total <= 0 {
        return 0;
    }
    div_round(part * 100, total)
}

/// Ratio with four decimals, for rates such as the savings rate.
pub fn ratio(part: i64, total: i64) -> f64 {
    if total == 0 {
        return 0.0;
    }
    js_round(part as f64 / total as f64 * 10_000.0) as f64 / 10_000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_spanish_and_plain_formats() {
        let cases = [
            ("12", Some(1200)),
            ("12,5", Some(1250)),
            ("12,50", Some(1250)),
            ("1.234,56", Some(123_456)),
            ("1234.56", Some(123_456)),
            ("1.234", Some(123_400)),
            ("12.5", Some(1250)),
            ("-3,20", Some(-320)),
            ("−3,20", Some(-320)),
            ("+7", Some(700)),
            ("12 €", Some(1200)),
            ("12 EUR", Some(1200)),
            (",5", Some(50)),
            ("1,234.56", Some(123_456)),
            ("12,345", None),
            ("1.2.3", None),
            ("abc", None),
            ("", None),
            ("1,2,3", None),
            ("12.34.56,7", None),
            ("1.23,45", None),
        ];
        for (input, expected) in cases {
            assert_eq!(parse_money(input), expected, "{input}");
        }
    }

    #[test]
    fn rejects_out_of_range() {
        assert_eq!(parse_money("99999999999999"), None);
        assert_eq!(parse_money("9999999999,99"), Some(MAX_ABS_CENTS));
    }

    #[test]
    fn formats_for_inputs_and_messages() {
        assert_eq!(cents_to_input(123_456), "1234,56");
        assert_eq!(cents_to_input(-5), "-0,05");
        assert_eq!(format_money(123_456), "1.234,56\u{a0}€");
        assert_eq!(format_money(-100), "-1,00\u{a0}€");
        assert_eq!(format_money(123_456_789), "1.234.567,89\u{a0}€");
    }

    #[test]
    fn percentages_and_ratios() {
        assert_eq!(percent_of(25, 30), 83);
        assert_eq!(percent_of(1, 0), 0);
        assert_eq!(percent_of(35, 30), 117);
        assert_eq!(ratio(1, 3), 0.3333);
        assert_eq!(ratio(5, 0), 0.0);
        assert_eq!(div_round(5, 2), 3);
        assert_eq!(div_round(-5, 2), -2);
        assert_eq!(js_round(-2.5), -2);
    }
}
