//! `lower` of web/hwcore.js: expands min/max/abs/clamp/divide/and/or/not into basic parts.
use crate::jsnum::{f, log2_is_integer_pow2, nf64, undef, UNDEF};
use serde_json::{json, Map, Number, Value};
use std::collections::HashSet;

pub type Obj = Map<String, Value>;

/// Compile error, same as a JS `Error` with an optional `blockId` property.
#[derive(Debug, Clone)]
pub struct CompileError {
    pub message: String,
    /// `None` = property not set (undefined). Can hold any JSON value.
    pub block_id: Option<Value>,
}

impl std::fmt::Display for CompileError {
    fn fmt(&self, fm: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(fm, "{}", self.message)
    }
}

impl std::error::Error for CompileError {}

pub type CR<T> = Result<T, CompileError>;

pub fn ce(message: impl Into<String>) -> CompileError {
    CompileError { message: message.into(), block_id: None }
}

fn uv(o: &Obj, k: &str) -> Value {
    o.get(k).cloned().unwrap_or_else(undef)
}

fn num_value(x: f64) -> Value {
    Value::Number(Number::from_f64(x).unwrap_or_else(|| Number::from(0)))
}

struct Lowering {
    used: HashSet<String>,
    parts: Vec<Value>,
    serial: u64,
}

impl Lowering {
    fn fresh_id(&mut self) -> String {
        loop {
            let id = format!("__lower{}", self.serial);
            self.serial += 1;
            if !self.used.contains(&id) {
                self.used.insert(id.clone());
                return id;
            }
        }
    }

    /// `add`: new part with a fresh id, pushed to the output.
    fn add(&mut self, mut p: Obj) -> String {
        let id = self.fresh_id();
        let mut o = Obj::new();
        o.insert("id".into(), Value::String(id.clone()));
        o.append(&mut p);
        self.parts.push(Value::Object(o));
        id
    }

    fn pick(&mut self, a: Value, b: Value, maximum: bool, target: Option<Value>, block_id: Option<Value>) {
        let mut cmp = Obj::new();
        cmp.insert("op".into(), json!("compare"));
        cmp.insert("a".into(), a.clone());
        cmp.insert("b".into(), b.clone());
        cmp.insert("relation".into(), json!(">"));
        let c = self.add(cmp);
        let mut o = Obj::new();
        if let Some(t) = target {
            o.insert("id".into(), t);
        }
        o.insert("op".into(), json!("index"));
        o.insert("index".into(), Value::String(c));
        o.insert("candidates".into(), if maximum { json!([b.clone(), a.clone()]) } else { json!([a.clone(), b.clone()]) });
        if let Some(bid) = block_id {
            o.insert("blockId".into(), bid);
        }
        o.insert("rangeOperation".into(), json!({"a": a, "b": b, "maximum": maximum}));
        self.parts.push(Value::Object(o));
    }

    fn expand(&mut self, pv: &Value) -> CR<()> {
        let p = match pv {
            Value::Object(o) => o,
            // JS pushes a copy without the id; compile() rejects it. Keep the value as is.
            other => {
                self.parts.push(other.clone());
                return Ok(());
            }
        };
        let op = p.get("op").and_then(|v| v.as_str());
        match op {
            Some("min") | Some("max") => {
                let maximum = op == Some("max");
                self.pick(uv(p, "a"), uv(p, "b"), maximum, p.get("id").cloned(), p.get("blockId").cloned());
            }
            Some("abs") => {
                let value = uv(p, "value");
                let mk = |sign: i32, value: &Value| {
                    let mut o = Obj::new();
                    o.insert("op".into(), json!("reglu"));
                    o.insert("terms".into(), json!([]));
                    o.insert("bias".into(), json!(1));
                    o.insert("gate".into(), json!([[value.clone(), sign]]));
                    o.insert("gateBias".into(), json!(0));
                    o
                };
                let a = self.add(mk(1, &value));
                let b = self.add(mk(-1, &value));
                let mut o = p.clone();
                o.insert("op".into(), json!("affine"));
                o.insert("terms".into(), json!([[a, 1], [b, 1]]));
                o.insert("bias".into(), json!(0));
                self.parts.push(Value::Object(o));
            }
            Some("clamp") => {
                let low = p.get("low");
                let high = p.get("high");
                let (lo_v, hi_v) = match (low, high) {
                    (Some(Value::Number(l)), Some(Value::Number(h))) => (nf64(l), nf64(h)),
                    _ => return Err(ce("자르기의 아래 값은 위 값보다 클 수 없습니다.")),
                };
                if !(lo_v.is_finite() && hi_v.is_finite() && lo_v <= hi_v) {
                    return Err(ce("자르기의 아래 값은 위 값보다 클 수 없습니다."));
                }
                let mut c1 = Obj::new();
                c1.insert("op".into(), json!("constant"));
                c1.insert("value".into(), low.cloned().unwrap_or_else(undef));
                let lo = self.add(c1);
                let mut c2 = Obj::new();
                c2.insert("op".into(), json!("constant"));
                c2.insert("value".into(), high.cloned().unwrap_or_else(undef));
                let hi = self.add(c2);
                // `mid` is added and popped again, then expanded as a max part without blockId.
                let mid = self.fresh_id();
                self.pick(uv(p, "value"), Value::String(lo), true, Some(Value::String(mid.clone())), None);
                self.pick(Value::String(mid), Value::String(hi), false, p.get("id").cloned(), p.get("blockId").cloned());
            }
            Some("divide") => {
                let d = match p.get("divisor") {
                    Some(Value::Number(n)) => nf64(n),
                    _ => f64::NAN,
                };
                let ok = d.is_finite() && d > 0.0 && log2_is_integer_pow2(d) && f(d) == d && f(1.0 / d).is_finite();
                if !ok {
                    return Err(ce("나누기는 양수인 2의 거듭제곱 f32 상수만 됩니다. 다른 수는 반올림 오차가 있어 막습니다."));
                }
                let mut o = p.clone();
                o.insert("op".into(), json!("affine"));
                o.insert("terms".into(), json!([[uv(p, "value"), num_value(1.0 / d)]]));
                o.insert("bias".into(), num_value(-0.0));
                self.parts.push(Value::Object(o));
            }
            Some("and") | Some("or") | Some("not") => {
                let op = op.unwrap_or("");
                let checked: Vec<Value> = if op == "not" { vec![uv(p, "a")] } else { vec![uv(p, "a"), uv(p, "b")] };
                let q: Obj = if op == "not" {
                    let mut q = Obj::new();
                    q.insert("op".into(), json!("affine"));
                    q.insert("terms".into(), json!([[uv(p, "a"), -1]]));
                    q.insert("bias".into(), json!(1));
                    q
                } else {
                    let mut product = Obj::new();
                    product.insert("op".into(), json!("reglu"));
                    product.insert("terms".into(), json!([[uv(p, "a"), 1]]));
                    product.insert("bias".into(), json!(0));
                    product.insert("gate".into(), json!([[uv(p, "b"), 1]]));
                    product.insert("gateBias".into(), json!(0));
                    if op == "and" {
                        product
                    } else {
                        let pid = self.add(product);
                        let mut q = Obj::new();
                        q.insert("op".into(), json!("affine"));
                        q.insert("terms".into(), json!([[uv(p, "a"), 1], [uv(p, "b"), 1], [pid, -1]]));
                        q.insert("bias".into(), json!(0));
                        q
                    }
                };
                let mut o = p.clone();
                for (k, v) in q {
                    o.insert(k, v);
                }
                o.insert("bitInputs".into(), Value::Array(checked));
                o.insert("resultBit".into(), json!(true));
                self.parts.push(Value::Object(o));
            }
            _ => {
                let mut o = p.clone();
                o.remove("bitInputs");
                o.remove("resultBit");
                o.remove("rangeOperation");
                self.parts.push(Value::Object(o));
            }
        }
        Ok(())
    }
}

/// Returns the lowered part list. Error `block_id` = the failing part's blockId (set like JS).
pub fn lower(parts_in: &[Value]) -> CR<Vec<Value>> {
    let mut used = HashSet::new();
    for p in parts_in {
        match p {
            Value::Null => return Err(ce("Cannot read properties of null (reading 'id')")),
            Value::Object(o) => {
                if let Some(Value::String(s)) = o.get("id") {
                    used.insert(s.clone());
                }
            }
            _ => {}
        }
    }
    let mut l = Lowering { used, parts: Vec::with_capacity(parts_in.len()), serial: 0 };
    for p in parts_in {
        if let Err(mut e) = l.expand(p) {
            e.block_id = match p {
                Value::Object(o) => o.get("blockId").cloned(),
                _ => None,
            };
            return Err(e);
        }
    }
    let _ = UNDEF;
    Ok(l.parts)
}
