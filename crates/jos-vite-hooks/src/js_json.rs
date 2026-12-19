//! `JSON.stringify(JSON.parse(text))` byte for byte: a parsed value prints
//! the way a JavaScript engine prints it, so the build output does not change
//! with the language the transform runs in.
//!
//! Two JavaScript rules differ from serde_json's own printer: an object lists
//! its array-index keys first, in ascending order, then the other keys in
//! insertion order; and a number prints as `Number.prototype.toString` does.
//! Strings escape the same characters in both.

use serde_json::{Map, Number, Value};

/// The JSON text of `value`, as `JSON.stringify` writes it with no indent.
pub fn stringify(value: &Value) -> String {
    let mut out = String::new();
    write_value(&mut out, value);
    out
}

fn write_value(out: &mut String, value: &Value) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
        Value::Number(number) => out.push_str(&js_number(number)),
        Value::String(text) => write_string(out, text),
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_value(out, item);
            }
            out.push(']');
        }
        Value::Object(map) => write_object(out, map),
    }
}

fn write_string(out: &mut String, text: &str) {
    out.push_str(&serde_json::to_string(text).expect("a string always serializes"));
}

fn write_object(out: &mut String, map: &Map<String, Value>) {
    let mut indexed: Vec<(u32, &String, &Value)> = map
        .iter()
        .filter_map(|(key, value)| array_index(key).map(|index| (index, key, value)))
        .collect();
    indexed.sort_by_key(|(index, _, _)| *index);
    let named = map.iter().filter(|(key, _)| array_index(key).is_none());
    out.push('{');
    let entries = indexed
        .into_iter()
        .map(|(_, key, value)| (key, value))
        .chain(named);
    for (position, (key, value)) in entries.enumerate() {
        if position > 0 {
            out.push(',');
        }
        write_string(out, key);
        out.push(':');
        write_value(out, value);
    }
    out.push('}');
}

/// The ECMAScript array index a property key names, if any: the canonical
/// decimal form of an integer below 2^32 - 1.
fn array_index(key: &str) -> Option<u32> {
    let canonical = key == "0" || (!key.starts_with('0') && !key.is_empty());
    if !canonical || !key.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|index| *index != u32::MAX)
}

/// `Number.prototype.toString()` of the double `JSON.parse` would produce.
fn js_number(number: &Number) -> String {
    let value = number.as_f64().expect("serde_json numbers convert to f64");
    if !value.is_finite() {
        return "null".to_owned();
    }
    if value == 0.0 {
        return "0".to_owned();
    }
    let sign = if value < 0.0 { "-" } else { "" };
    // `{:e}` prints the shortest digits that round-trip, as ECMAScript's
    // Number::toString requires: `d[.ddd]e<exp>`.
    let scientific = format!("{:e}", value.abs());
    let (mantissa, exponent) = scientific
        .split_once('e')
        .expect("scientific notation has an exponent");
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let exponent: i32 = exponent.parse().expect("the exponent is an integer");
    let k = digits.len() as i32;
    let n = exponent + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        let (whole, fraction) = digits.split_at(n as usize);
        format!("{whole}.{fraction}")
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let exponent = n - 1;
        let exponent_sign = if exponent < 0 { '-' } else { '+' };
        let (first, rest) = digits.split_at(1);
        let rest = if rest.is_empty() {
            String::new()
        } else {
            format!(".{rest}")
        };
        format!("{first}{rest}e{exponent_sign}{}", exponent.abs())
    };
    format!("{sign}{body}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round_trip(text: &str) -> String {
        stringify(&serde_json::from_str(text).unwrap())
    }

    #[test]
    fn prints_numbers_as_javascript_does() {
        // Expected values from node: JSON.stringify(JSON.parse(text)).
        let cases = [
            ("1.0", "1"),
            ("-0", "0"),
            ("0.1", "0.1"),
            ("100", "100"),
            ("1e21", "1e+21"),
            ("123456789012345678901", "123456789012345680000"),
            ("1e-7", "1e-7"),
            ("0.000001", "0.000001"),
            ("1.5e-10", "1.5e-10"),
            ("9007199254740993", "9007199254740992"),
            ("-12.5", "-12.5"),
            ("2.5e300", "2.5e+300"),
        ];
        for (text, expected) in cases {
            assert_eq!(round_trip(text), expected, "{text}");
        }
    }

    #[test]
    fn lists_array_index_keys_first() {
        // 2^32 - 1 is not an array index; 2^32 - 2 is the largest one.
        let not_index = u32::MAX;
        let largest = u32::MAX - 1;
        assert_eq!(
            round_trip(&format!(
                r#"{{"b":1,"{not_index}":6,"2":2,"a":3,"{largest}":7,"1":4,"01":5}}"#
            )),
            format!(r#"{{"1":4,"2":2,"{largest}":7,"b":1,"{not_index}":6,"a":3,"01":5}}"#)
        );
    }

    #[test]
    fn keeps_the_first_position_of_a_repeated_key() {
        assert_eq!(round_trip(r#"{"a":1,"b":2,"a":3}"#), r#"{"a":3,"b":2}"#);
    }

    #[test]
    fn escapes_strings_as_javascript_does() {
        assert_eq!(
            round_trip(r#"["\u0001\b\f\n\r\t\"\\/é\u2028"]"#),
            "[\"\\u0001\\b\\f\\n\\r\\t\\\"\\\\/é\u{2028}\"]"
        );
    }
}
