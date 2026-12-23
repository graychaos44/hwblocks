//! Small helpers that reproduce JavaScript number behaviour used by web/hwcore.js.
//! `f` = Math.fround, `jmin`/`jmax` = Math.min/Math.max (NaN propagates, -0 < +0).
use serde_json::Value;

/// Value of a JSON number as JavaScript's JSON.parse would give it. serde_json is built with `arbitrary_precision`,
/// so a literal such as 1e999 stays a Number (text); it becomes Infinity here, 1e-46 becomes 0, -1e-46 becomes -0.
pub fn nf64(n: &serde_json::Number) -> f64 {
    match n.as_f64() {
        Some(x) => x,
        None => n.to_string().parse::<f64>().unwrap_or(f64::NAN),
    }
}

/// Math.fround.
#[inline]
pub fn f(x: f64) -> f64 {
    (x as f32) as f64
}

/// Math.min of two numbers.
#[inline]
pub fn jmin(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() {
            a
        } else {
            b
        }
    } else if a < b {
        a
    } else {
        b
    }
}

/// Math.max of two numbers.
#[inline]
pub fn jmax(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() {
            b
        } else {
            a
        }
    } else if a > b {
        a
    } else {
        b
    }
}

/// 2 ** e for integer e, exact in the double range (0 / infinity outside).
pub fn pow2(e: i64) -> f64 {
    if e > 1023 {
        f64::INFINITY
    } else if e >= -1022 {
        f64::from_bits(((e + 1023) as u64) << 52)
    } else if e >= -1074 {
        f64::from_bits(1u64 << (e + 1074))
    } else {
        0.0
    }
}

/// Math.floor(Math.log2(x)) for finite x > 0 (exact for powers of two).
pub fn floor_log2(x: f64) -> i64 {
    let bits = x.to_bits();
    let ex = ((bits >> 52) & 0x7ff) as i64;
    if ex == 0 {
        x.log2().floor() as i64
    } else {
        ex - 1023
    }
}

/// Number.isInteger(Math.log2(x)) for the cell grid check.
pub fn log2_is_integer(x: f64) -> bool {
    let l = x.log2();
    l.is_finite() && l == l.trunc()
}

/// JavaScript truthiness of a JSON value.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => {
            let x = nf64(n);
            x != 0.0 && !x.is_nan()
        }
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// Marker for a JavaScript `undefined` inside a generated array (never equal to a part id).
pub const UNDEF: &str = "\u{1}undefined";

pub fn undef() -> Value {
    Value::String(UNDEF.to_string())
}

/// Number.prototype.toString (radix 10): shortest round-trip digits, JS layout rules.
fn num_str(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let sign = if x < 0.0 { "-" } else { "" };
    let sci = format!("{:e}", x.abs()); // d.ddddde<exp>
    let (mant, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().unwrap_or(0) + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let es = if e < 0 { format!("-{}", -e) } else { format!("+{e}") };
        if k == 1 {
            format!("{digits}e{es}")
        } else {
            format!("{}.{}e{es}", &digits[..1], &digits[1..])
        }
    };
    format!("{sign}{body}")
}

/// String(value) for messages ('없는 부품 참조: ' + id).
pub fn js_str(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => num_str(nf64(n)),
        Some(Value::String(s)) => {
            if s == UNDEF {
                "undefined".into()
            } else {
                s.clone()
            }
        }
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::Null => String::new(),
                Value::String(s) if s == UNDEF => String::new(),
                other => js_str(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// Number.isInteger(Math.log2(d)) for an f32-valued positive finite d: true exactly for powers of two.
pub fn log2_is_integer_pow2(d: f64) -> bool {
    let bits = d.to_bits();
    d.is_finite() && d > 0.0 && (bits & ((1u64 << 52) - 1)) == 0 && ((bits >> 52) & 0x7ff) != 0
}

/// SameValueZero for JSON values (used by `new Set(members).size`): numbers by value, others structurally.
pub fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (nf64(x), nf64(y));
            x == y || (x.is_nan() && y.is_nan())
        }
        (Value::Array(_), Value::Array(_)) | (Value::Object(_), Value::Object(_)) => false, // distinct objects in JS
        _ => a == b,
    }
}

/// Row sums of one layer: `bias + w0*x0 + w1*x1 ...` in f32, each product and each sum rounded, in order.
/// Hot path: plain f32 multiply-add per row and one OR of "is NaN" flags. NaN is sticky, so if no row sum is NaN no NaN occurred on
/// the way. Only a layer with a NaN row is summed again with the node rule: when both operands of an add are NaN the result is the
/// second one (V8 emits the add with swapped operands; NaN payloads are not defined by ECMAScript, this reproduces node 22).
#[inline(always)]
pub fn layer_sums(biases: &[f32], offsets: &[u32], cols: &[u32], weights: &[f32], values: &[f32], sums: &mut [f32]) {
    let mut any_nan = false;
    for r in 0..biases.len() {
        let (a, b) = (offsets[r] as usize, offsets[r + 1] as usize);
        let mut v = biases[r];
        for (w, &c) in weights[a..b].iter().zip(&cols[a..b]) {
            v += *w * values[c as usize];
        }
        any_nan |= v.is_nan();
        sums[r] = v;
    }
    if any_nan {
        layer_sums_nan(biases, offsets, cols, weights, values, sums);
    }
}

#[cold]
#[inline(never)]
fn layer_sums_nan(biases: &[f32], offsets: &[u32], cols: &[u32], weights: &[f32], values: &[f32], sums: &mut [f32]) {
    for r in 0..biases.len() {
        let (a, b) = (offsets[r] as usize, offsets[r + 1] as usize);
        let mut v = biases[r];
        for (w, &c) in weights[a..b].iter().zip(&cols[a..b]) {
            let p = *w * values[c as usize]; // the coefficient is finite, so only the value can make a NaN product
            let r2 = v + p;
            v = if r2.is_nan() && v.is_nan() && p.is_nan() { p } else { r2 };
        }
        sums[r] = v;
    }
}

/// One row sum with the node NaN rule (plain multiply-add; only a NaN result is summed again with the rule).
#[inline(always)]
pub fn row_sum_one(bias: f32, weights: &[f32], cols: &[u32], values: &[f32]) -> f32 {
    let mut v = bias;
    for (w, &c) in weights.iter().zip(cols) {
        v += *w * values[c as usize];
    }
    if v.is_nan() {
        let mut v = bias;
        for (w, &c) in weights.iter().zip(cols) {
            let p = *w * values[c as usize];
            let r = v + p;
            v = if r.is_nan() && v.is_nan() && p.is_nan() { p } else { r };
        }
        return v;
    }
    v
}

/// `v * gate` with the same NaN rule (both NaN: the second operand, the gate).
#[inline(always)]
pub fn mul_gate(v: f32, g: f32) -> f32 {
    let r = v * g;
    if r.is_nan() && v.is_nan() && g.is_nan() {
        g
    } else {
        r
    }
}
