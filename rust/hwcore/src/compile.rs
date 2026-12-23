//! `compile` and `statistics` of web/hwcore.js, ported expression by expression.
//! Floats: f32 rounding where JS uses Math.fround (`f`), plain f64 where JS uses doubles.
use crate::jsnum::*;
use crate::lower::{ce, lower, Obj, CR};
use crate::hex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Affine,
    Reglu,
    Boolean,
    Index,
    /// pass `table`: a region replaced by a pattern table (`Program::tables[Op::table]`); only in optimized programs
    Table,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Affine => "affine",
            Kind::Reglu => "reglu",
            Kind::Boolean => "boolean",
            Kind::Index => "index",
            Kind::Table => "table",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Op {
    pub kind: Kind,
    pub terms: Vec<(usize, f32)>,
    pub bias: f32,
    pub gate: Vec<(usize, f32)>,
    pub gate_bias: f32,
    pub candidates: Vec<usize>,
    pub wire: usize,
    pub depth: usize,
    /// compare difference must stay finite
    pub finite: bool,
    /// select condition wire that must be exactly 0 or 1 at run time
    pub bit_condition: Option<usize>,
    pub short_compare: Option<bool>,
    pub approximate_compare: bool,
    /// index into `Program::tables` for `Kind::Table`
    pub table: u32,
}

#[derive(Clone, Debug)]
pub struct CellInfo {
    pub id: String,
    pub name: String,
    /// 1 = input, 3 = memory
    pub policy: u8,
    /// f32-valued
    pub min: f64,
    pub max: f64,
    pub initial: f64,
    /// raw `grid` of the circuit JSON (None = undefined)
    pub grid: Option<f64>,
    pub wire: usize,
    pub next_wire: usize,
    next_ref: Option<Value>,
}

#[derive(Clone, Debug)]
pub struct Layer {
    pub depth: usize,
    /// indices into `Program::ops`, in op order
    pub ops: Vec<usize>,
    pub offsets: Vec<u32>,
    pub columns: Vec<u32>,
    pub weights: Vec<f32>,
    pub biases: Vec<f32>,
    /// left row index of each op
    pub left: Vec<u32>,
    /// gate row index of each op (-1 = none)
    pub gate_row: Vec<i64>,
    /// counts per kind in order of first appearance
    pub kinds: Vec<(Kind, usize)>,
}

#[derive(Clone, Debug)]
pub struct Program {
    pub cells: Vec<CellInfo>,
    pub outputs: Vec<(String, usize)>,
    pub ops: Vec<Op>,
    pub layers: Vec<Layer>,
    pub onehot: Vec<(String, Vec<usize>)>,
    pub width: usize,
    pub disabled: Vec<String>,
    pub learned: usize,
    pub adapters: usize,
    pub adapter_kinds: Vec<(String, usize)>,
    /// true for a program rewritten by `opt::cse`: removed duplicate wires are never computed; it is for running only
    /// (no `.hwc` export, `ops[wire - cells]` indexing and `network_json` are not valid for it)
    pub optimized: bool,
    /// pattern tables of the `table` pass (empty otherwise)
    pub tables: Vec<crate::table::TableUnit>,
}

#[derive(Clone, Copy, Debug)]
struct Fact {
    min: f64,
    max: f64,
    grid: Option<f64>,
    constant: Option<f64>,
}

#[derive(Clone, Copy, Debug)]
struct Form {
    min: f64,
    max: f64,
    grid: Option<f64>,
    size: f64,
}

macro_rules! need {
    ($cond:expr, $msg:expr) => {
        if !($cond) {
            return Err(ce($msg));
        }
    };
}

/// JS `number(x)`: a finite f32-representable number, rounded to f32.
fn number_val(v: Option<&Value>) -> CR<f64> {
    if let Some(Value::Number(n)) = v {
        let x = nf64(n);
        if x.is_finite() && f(x).is_finite() {
            return Ok(f(x));
        }
    }
    Err(ce("유한한 f32 숫자가 필요합니다."))
}

fn number_f64(x: f64) -> CR<f64> {
    if x.is_finite() && f(x).is_finite() {
        Ok(f(x))
    } else {
        Err(ce("유한한 f32 숫자가 필요합니다."))
    }
}

/// `number(p.x ?? 0)`
fn num_or0(v: Option<&Value>) -> CR<f64> {
    match v {
        None | Some(Value::Null) => Ok(0.0),
        other => number_val(other),
    }
}

pub(crate) fn low_power(x: f64) -> f64 {
    let x = x.abs();
    if x == 0.0 {
        return f64::INFINITY;
    }
    let e = floor_log2(x);
    let mut g = pow2(e);
    while x % g != 0.0 {
        g /= 2.0;
        if g == 0.0 || !g.is_finite() {
            break; // JS would spin forever on a non-f32 input; unreachable for f32 values
        }
    }
    g
}

fn grid_num(g: Option<f64>) -> f64 {
    g.unwrap_or(0.0)
}

#[derive(Clone)]
enum Step<'a> {
    /// `get(ref)`
    Get(Option<&'a Value>),
    /// `get(ref)` followed by the `bit()` test of bitInputs (stops at the first non-bit like `every`)
    GetBit(Option<&'a Value>),
    /// `number(v)` must pass
    Num(Option<&'a Value>),
    /// `number(v ?? 0)` must pass
    NumOr0(Option<&'a Value>),
    /// throw
    Fail(String),
}

struct Frame<'a> {
    part: usize,
    stage: u8,
    plan: Vec<Step<'a>>,
    cursor: usize,
    resolved: Vec<usize>,
    w: usize,
}

struct Ctx<'a> {
    parts: &'a [Obj],
    part_idx: &'a HashMap<String, usize>,
    wire_of: Vec<Option<usize>>,
    visiting: Vec<bool>,
    ncells: usize,
    ops: Vec<Op>,
    depth: Vec<usize>,
    facts: Vec<Fact>,
    index_share: HashMap<(usize, Vec<usize>), usize>,
}

impl<'a> Ctx<'a> {
    fn form(&self, t: &[(usize, f32)], b: f32) -> Form {
        let b = b as f64;
        let mut min = b;
        let mut max = b;
        let mut grid = low_power(b);
        let mut size = b.abs();
        let mut exact = true;
        for &(w, k) in t {
            let k = k as f64;
            let q = &self.facts[w];
            let lo = f(k * if k > 0.0 { q.min } else { q.max });
            let hi = f(k * if k > 0.0 { q.max } else { q.min });
            min = f(min + lo);
            max = f(max + hi);
            if q.grid.is_none() {
                exact = false;
            }
            if k != 0.0 {
                grid = jmin(grid, grid_num(q.grid) * low_power(k));
            }
            size += k.abs() * jmax(q.min.abs(), q.max.abs());
        }
        if min.is_nan() || max.is_nan() {
            min = f64::NEG_INFINITY;
            max = f64::INFINITY;
        }
        let g = if !exact || !size.is_finite() || grid < pow2(-149) || size > 16777216.0 * grid {
            None
        } else if grid == f64::INFINITY {
            Some(pow2(127))
        } else {
            Some(grid)
        };
        Form { min, max, grid: g, size }
    }

    fn bit(&self, w: usize) -> bool {
        let q = &self.facts[w];
        q.min >= 0.0 && q.max <= 1.0 && grid_num(q.grid) >= 1.0
    }

    fn row_value(&self, t: &[(usize, f32)], b: f32) -> Option<f64> {
        let mut v = b as f64;
        for &(w, k) in t {
            let c = self.facts[w].constant?;
            v = f(v + f(k as f64 * c));
        }
        Some(v)
    }

    #[allow(clippy::too_many_arguments)]
    fn emit(
        &mut self,
        kind: Kind,
        terms_in: &[(usize, f64)],
        bias_in: f64,
        gate_in: &[(usize, f64)],
        gate_bias_in: f64,
        candidates: &[usize],
        optimize: bool,
    ) -> CR<usize> {
        let mut terms: Vec<(usize, f32)> = Vec::with_capacity(terms_in.len());
        for &(w, c) in terms_in {
            terms.push((w, number_f64(c)? as f32));
        }
        let mut bias = number_f64(bias_in)? as f32;
        let mut gate: Vec<(usize, f32)> = Vec::with_capacity(gate_in.len());
        for &(w, c) in gate_in {
            gate.push((w, number_f64(c)? as f32));
        }
        let mut gate_bias = number_f64(gate_bias_in)? as f32;
        let mut kind = kind;
        if kind == Kind::Affine && optimize {
            // flatten the identity first term (only +0 bias, no `finite` flag)
            while !terms.is_empty() && bias == 0.0 && bias.is_sign_positive() && terms[0].1 == 1.0 {
                let w0 = terms[0].0;
                let inner = if w0 >= self.ncells { self.ops.get(w0 - self.ncells) } else { None };
                let inner = match inner {
                    Some(i) if i.kind == Kind::Affine && i.bias == 0.0 && i.bias.is_sign_positive() && !i.finite => i,
                    _ => break,
                };
                if terms.len() == 1 {
                    return Ok(inner.wire);
                }
                if inner.terms.len() > 1 {
                    break;
                }
                let mut nt = inner.terms.clone();
                nt.extend_from_slice(&terms[1..]);
                terms = nt;
            }
            // fold constants from the front only
            let mut skip = 0usize;
            while skip < terms.len() {
                let (w, k) = terms[skip];
                match self.facts[w].constant {
                    Some(c) => {
                        let next = f(bias as f64 + f(k as f64 * c));
                        if !next.is_finite() {
                            break;
                        }
                        bias = next as f32;
                        skip += 1;
                    }
                    None => break,
                }
            }
            if skip > 0 {
                terms.drain(..skip);
            }
        }
        let mut constant: Option<f64> = if kind == Kind::Index { None } else { self.row_value(&terms, bias) };
        if kind == Kind::Reglu {
            if let Some(cv) = constant {
                constant = self.row_value(&gate, gate_bias).map(|g| f(cv * jmax(0.0, g)));
            }
        }
        if kind == Kind::Boolean {
            if let Some(cv) = constant {
                constant = Some(f(f(cv + 8388609.0) - 8388609.0));
            }
        }
        match constant {
            Some(c) if c.is_finite() => {
                kind = Kind::Affine;
                terms = Vec::new();
                gate = Vec::new();
                bias = c as f32;
                gate_bias = 0.0;
            }
            _ => constant = None,
        }
        if kind == Kind::Index {
            let key = (gate[0].0, candidates.to_vec());
            if let Some(&w) = self.index_share.get(&key) {
                return Ok(w);
            }
        }
        let mut dm = 0usize;
        for &(w, _) in terms.iter().chain(gate.iter()) {
            dm = dm.max(self.depth[w]);
        }
        for &w in candidates {
            dm = dm.max(self.depth[w]);
        }
        let d = 1 + dm;
        let w = self.ncells + self.ops.len();
        let left = self.form(&terms, bias);
        let right = self.form(&gate, gate_bias);
        let mut q = Fact { min: left.min, max: left.max, grid: left.grid, constant };
        match kind {
            Kind::Reglu => {
                let products = [
                    f(left.min * jmax(0.0, right.min)),
                    f(left.min * jmax(0.0, right.max)),
                    f(left.max * jmax(0.0, right.min)),
                    f(left.max * jmax(0.0, right.max)),
                ];
                q.min = products.iter().fold(f64::INFINITY, |a, &b| jmin(a, b));
                q.max = products.iter().fold(f64::NEG_INFINITY, |a, &b| jmax(a, b));
                if q.min.is_nan() || q.max.is_nan() {
                    q.min = f64::NEG_INFINITY;
                    q.max = f64::INFINITY;
                }
                let grid = grid_num(left.grid) * grid_num(right.grid);
                q.grid = if left.grid.is_some()
                    && right.grid.is_some()
                    && grid >= pow2(-149)
                    && left.size * right.size <= 16777216.0 * grid
                {
                    Some(jmin(grid, pow2(127)))
                } else {
                    None
                };
            }
            Kind::Boolean => {
                q.min = f(f(left.min + 8388609.0) - 8388609.0);
                q.max = f(f(left.max + 8388609.0) - 8388609.0);
                q.grid = None;
                if left.min >= 0.0 && left.max <= 1.0 {
                    q.min = 0.0;
                    q.max = 1.0;
                    q.grid = Some(1.0);
                }
            }
            Kind::Index => {
                q.min = candidates.iter().fold(f64::INFINITY, |a, &c| jmin(a, self.facts[c].min));
                q.max = candidates.iter().fold(f64::NEG_INFINITY, |a, &c| jmax(a, self.facts[c].max));
                q.grid = if candidates.iter().all(|&c| self.facts[c].grid.is_some()) {
                    Some(candidates.iter().fold(f64::INFINITY, |a, &c| jmin(a, grid_num(self.facts[c].grid))))
                } else {
                    None
                };
            }
            Kind::Affine | Kind::Table => {}
        }
        if kind == Kind::Index {
            self.index_share.entry((gate[0].0, candidates.to_vec())).or_insert(w);
        }
        self.ops.push(Op {
            kind,
            terms,
            bias,
            gate,
            gate_bias,
            candidates: candidates.to_vec(),
            wire: w,
            depth: d,
            finite: false,
            bit_condition: None,
            short_compare: None,
            approximate_compare: false,
            table: 0,
        });
        self.facts.push(q);
        self.depth.push(d);
        Ok(w)
    }

    fn affine(&mut self, t: &[(usize, f64)], b: f64) -> CR<usize> {
        self.emit(Kind::Affine, t, b, &[], 0.0, &[], false)
    }

    fn relu(&mut self, t: &[(usize, f64)], b: f64) -> CR<usize> {
        self.emit(Kind::Reglu, &[], 1.0, t, b, &[], false)
    }

    /// Sign of `d` as a bit; the big value is clipped first so subtraction does not lose it.
    fn positive(&mut self, d: usize, sign: f64) -> CR<usize> {
        let q = self.facts[d];
        let bound = jmax(q.min.abs(), q.max.abs());
        let mut x = d;
        let mut exponent: i64 = if bound.is_finite() {
            let b = if bound == 0.0 { 1.0 } else { bound };
            std::cmp::max(0, b.log2().ceil() as i64)
        } else {
            128
        };
        let mut gain: i64 = 0;
        let mut first = true;
        while first || exponent > 0 || gain < 149 {
            let next = std::cmp::max(0, exponent - 24);
            let power = std::cmp::min(std::cmp::min(127, 24 + next - exponent), 149 - gain);
            let scale = pow2(power);
            let limit = pow2(next);
            let t = [(x, scale * if first { sign } else { 1.0 })];
            let above = self.relu(&t, -limit)?;
            let positive_part = if first { Some(self.relu(&t, 0.0)?) } else { None };
            x = if first {
                self.affine(&[(positive_part.unwrap_or(0), 1.0), (above, -1.0)], 0.0)?
            } else {
                self.affine(&[(x, scale), (above, -1.0)], 0.0)?
            };
            exponent = next;
            gain += power;
            first = false;
        }
        Ok(x)
    }

    /// Part index named by a reference (`need(typeof id === 'string' && parts.has(id))`).
    fn lookup(&self, v: Option<&Value>) -> CR<usize> {
        let idx = match v {
            Some(Value::String(s)) => self.part_idx.get(s).copied(),
            _ => None,
        };
        idx.ok_or_else(|| ce(format!("없는 부품 참조: {}", js_str(v))))
    }

    /// `get(ref)` from outside any part (cell `next`, outputs).
    fn get_ref(&mut self, v: Option<&Value>) -> CR<usize> {
        let i = self.lookup(v)?;
        self.resolve(i)
    }

    /// Steps of `terms(key)` in `get`: shape checks, then per term the reference and the coefficient check.
    fn terms_plan(p: &'a Obj, key: &str, id: &str, plan: &mut Vec<Step<'a>>) -> bool {
        let arr = match p.get(key) {
            Some(Value::Array(a)) => a,
            _ => {
                plan.push(Step::Fail(format!("항 목록이 필요합니다: {id}")));
                return false;
            }
        };
        for t in arr {
            match t {
                Value::Array(x) if x.len() == 2 => {
                    plan.push(Step::Get(x.first()));
                    plan.push(Step::Num(x.get(1)));
                }
                _ => {
                    plan.push(Step::Fail("항은 [부품, 계수]입니다.".into()));
                    return false;
                }
            }
        }
        true
    }

    /// Terms of `key` with the wires resolved by the plan (consumes `n` wires from `wires`).
    fn terms_values(p: &Obj, key: &str, wires: &mut std::slice::Iter<'_, usize>) -> CR<Vec<(usize, f64)>> {
        let mut out = Vec::new();
        if let Some(Value::Array(arr)) = p.get(key) {
            for t in arr {
                if let Value::Array(x) = t {
                    let w = *wires.next().ok_or_else(|| ce("internal: missing wire"))?;
                    out.push((w, number_val(x.get(1))?));
                }
            }
        }
        Ok(out)
    }

    /// Ordered list of the reference lookups and checks that `get` runs before it emits rows for part `p`.
    fn main_plan(p: &'a Obj, id: &str) -> Vec<Step<'a>> {
        let mut plan = Vec::new();
        match p.get("op").and_then(|v| v.as_str()) {
            Some("source") => plan.push(Step::Fail(format!("칸에 등록되지 않은 원천: {id}"))),
            Some("constant") => plan.push(Step::Num(p.get("value"))),
            Some("affine") => {
                if Self::terms_plan(p, "terms", id, &mut plan) {
                    plan.push(Step::NumOr0(p.get("bias")));
                }
            }
            Some("reglu") => {
                if Self::terms_plan(p, "terms", id, &mut plan) {
                    plan.push(Step::NumOr0(p.get("bias")));
                    if Self::terms_plan(p, "gate", id, &mut plan) {
                        plan.push(Step::NumOr0(p.get("gateBias")));
                    }
                }
            }
            Some("boolean") => plan.push(Step::Get(p.get("value"))),
            Some("multiply") => {
                plan.push(Step::Get(p.get("a")));
                plan.push(Step::Get(p.get("b")));
            }
            Some("select") => {
                plan.push(Step::Get(p.get("condition")));
                plan.push(Step::Get(p.get("yes")));
                plan.push(Step::Get(p.get("no")));
            }
            Some("compare") => {
                let rel = p.get("relation").and_then(|v| v.as_str());
                if matches!(rel, Some(">") | Some(">=") | Some("==")) {
                    plan.push(Step::Get(p.get("a")));
                    plan.push(Step::Get(p.get("b")));
                } else {
                    plan.push(Step::Fail("지원하지 않는 비교입니다.".into()));
                }
            }
            Some("index") => match p.get("candidates") {
                Some(Value::Array(a)) if !a.is_empty() => {
                    plan.push(Step::Get(p.get("index")));
                    for c in a {
                        plan.push(Step::Get(Some(c)));
                    }
                }
                _ => plan.push(Step::Fail("표 후보가 비었습니다.".into())),
            },
            _ => plan.push(Step::Fail(format!("모르는 연산: {}", js_str(p.get("op"))))),
        }
        plan
    }

    /// `get(id)` as an explicit stack machine. A frame walks its plan; an unresolved reference pushes a child frame
    /// (visiting set / cycle check as in `get`), and when the child is done the same step runs again and finds the wire.
    /// Row emission order, wire numbers, and the first error are the same as the recursive original.
    fn resolve(&mut self, root: usize) -> CR<usize> {
        if let Some(w) = self.wire_of[root] {
            return Ok(w);
        }
        let parts = self.parts;
        let pid = |i: usize| -> &'a str { parts[i].get("id").and_then(|v| v.as_str()).unwrap_or("") };
        need!(!self.visiting[root], format!("같은 틱 안의 순환 연결: {}", pid(root)));
        self.visiting[root] = true;
        let mut stack: Vec<Frame<'a>> = vec![Frame { part: root, stage: 0, plan: Self::main_plan(&parts[root], pid(root)), cursor: 0, resolved: Vec::new(), w: 0 }];
        loop {
            let top = stack.len() - 1;
            if stack[top].cursor < stack[top].plan.len() {
                let step = stack[top].plan[stack[top].cursor].clone();
                match step {
                    Step::Fail(m) => return Err(ce(m)),
                    Step::Num(v) => {
                        number_val(v)?;
                        stack[top].cursor += 1;
                    }
                    Step::NumOr0(v) => {
                        num_or0(v)?;
                        stack[top].cursor += 1;
                    }
                    Step::Get(v) | Step::GetBit(v) => {
                        let idx = self.lookup(v)?;
                        match self.wire_of[idx] {
                            Some(w) => {
                                if matches!(stack[top].plan[stack[top].cursor], Step::GetBit(_)) && !self.bit(w) {
                                    return Err(ce("그리고, 또는, 아니다에는 0/1 정수 입력이나 비교 결과를 연결하세요."));
                                }
                                stack[top].resolved.push(w);
                                stack[top].cursor += 1;
                            }
                            None => {
                                need!(!self.visiting[idx], format!("같은 틱 안의 순환 연결: {}", pid(idx)));
                                self.visiting[idx] = true;
                                stack.push(Frame { part: idx, stage: 0, plan: Self::main_plan(&parts[idx], pid(idx)), cursor: 0, resolved: Vec::new(), w: 0 });
                            }
                        }
                    }
                }
                continue;
            }
            // plan finished: run the stage's action
            let i = stack[top].part;
            let p: &'a Obj = &parts[i];
            match stack[top].stage {
                0 => {
                    let resolved = std::mem::take(&mut stack[top].resolved);
                    let w = self.finish_main(p, pid(i), &resolved)?;
                    let fr = &mut stack[top];
                    fr.w = w;
                    fr.stage = 1;
                    fr.cursor = 0;
                    fr.plan = Vec::new();
                    if let Some(r) = p.get("rangeOperation") {
                        if truthy(r) {
                            fr.plan.push(Step::Get(r.as_object().and_then(|o| o.get("a"))));
                            fr.plan.push(Step::Get(r.as_object().and_then(|o| o.get("b"))));
                        }
                    }
                }
                1 => {
                    let fr = &mut stack[top];
                    if fr.plan.len() == 2 {
                        let r = p.get("rangeOperation");
                        let maximum = r.and_then(|r| r.as_object()).and_then(|o| o.get("maximum")).map(truthy).unwrap_or(false);
                        let (qa, qb) = (self.facts[fr.resolved[0]], self.facts[fr.resolved[1]]);
                        let (mn, mx) = if maximum { (jmax(qa.min, qb.min), jmax(qa.max, qb.max)) } else { (jmin(qa.min, qb.min), jmin(qa.max, qb.max)) };
                        self.facts[fr.w].min = mn;
                        self.facts[fr.w].max = mx;
                    }
                    fr.stage = 2;
                    fr.cursor = 0;
                    fr.resolved.clear();
                    fr.plan = Vec::new();
                    if let Some(bi) = p.get("bitInputs") {
                        if truthy(bi) {
                            match bi {
                                Value::Array(a) => {
                                    for e in a {
                                        fr.plan.push(Step::GetBit(Some(e)));
                                    }
                                }
                                _ => fr.plan.push(Step::Fail("p.bitInputs.every is not a function".into())),
                            }
                        }
                    }
                }
                _ => {
                    let w = stack[top].w;
                    if p.get("bitInputs").map(truthy).unwrap_or(false) {
                        let constant = self.facts[w].constant;
                        self.facts[w] = Fact { min: 0.0, max: 1.0, grid: Some(1.0), constant };
                    }
                    self.visiting[i] = false;
                    self.wire_of[i] = Some(w);
                    stack.pop();
                    if stack.is_empty() {
                        return Ok(w);
                    }
                }
            }
        }
    }

    /// The emitting half of `get` for one part (all references are resolved; `res` holds their wires in plan order).
    fn finish_main(&mut self, p: &'a Obj, id: &str, res: &[usize]) -> CR<usize> {
        let ncells = self.ncells;
        let mut it = res.iter();
        let w: usize;
        match p.get("op").and_then(|v| v.as_str()) {
            Some("constant") => {
                let v = number_val(p.get("value"))?;
                w = self.affine(&[], v)?;
            }
            Some("affine") => {
                let t = Self::terms_values(p, "terms", &mut it)?;
                let b = num_or0(p.get("bias"))?;
                w = self.emit(Kind::Affine, &t, b, &[], 0.0, &[], true)?;
            }
            Some("reglu") => {
                let t = Self::terms_values(p, "terms", &mut it)?;
                let b = num_or0(p.get("bias"))?;
                let g = Self::terms_values(p, "gate", &mut it)?;
                let gb = num_or0(p.get("gateBias"))?;
                w = self.emit(Kind::Reglu, &t, b, &g, gb, &[], false)?;
            }
            Some("boolean") => {
                let a = res[0];
                w = if self.bit(a) { self.affine(&[(a, 1.0)], 0.0)? } else { self.emit(Kind::Boolean, &[(a, 1.0)], 0.0, &[], 0.0, &[], false)? };
            }
            Some("multiply") => {
                let (a, b) = (res[0], res[1]);
                let pos = self.emit(Kind::Reglu, &[(a, 1.0)], 0.0, &[(b, 1.0)], 0.0, &[], false)?;
                let neg = self.emit(Kind::Reglu, &[(a, 1.0)], 0.0, &[(b, -1.0)], 0.0, &[], false)?;
                w = self.affine(&[(pos, 1.0), (neg, -1.0)], 0.0)?;
            }
            Some("select") => {
                let (c, a, b) = (res[0], res[1], res[2]);
                let yes = self.emit(Kind::Reglu, &[(a, 1.0)], 0.0, &[(c, 1.0)], 0.0, &[], false)?;
                if !self.bit(c) {
                    self.ops[yes - ncells].bit_condition = Some(c);
                }
                let no = self.emit(Kind::Reglu, &[(b, 1.0)], 0.0, &[(c, -1.0)], 1.0, &[], false)?;
                w = self.affine(&[(yes, 1.0), (no, 1.0)], 0.0)?;
                if self.bit(c) && [a, b].iter().all(|&v| self.facts[v].min.is_finite() && self.facts[v].max.is_finite()) {
                    let qa = self.branch(p, "yes", a, true)?;
                    let qb = self.branch(p, "no", b, false)?;
                    let constant = self.facts[w].constant;
                    self.facts[w] = Fact {
                        min: jmin(qa.min, qb.min),
                        max: jmax(qa.max, qb.max),
                        grid: match (qa.grid, qb.grid) {
                            (Some(x), Some(y)) => Some(jmin(x, y)),
                            _ => None,
                        },
                        constant,
                    };
                }
            }
            Some("compare") => w = self.finish_compare(p, res[0], res[1])?,
            Some("index") => {
                w = self.emit(Kind::Index, &[], 0.0, &[(res[0], 1.0)], 0.0, &res[1..], false)?;
            }
            _ => return Err(ce(format!("모르는 연산: {}", js_str(p.get("op"))))),
        }
        let _ = id;
        Ok(w)
    }

    /// `compare` after both operands have wires.
    fn finish_compare(&mut self, p: &'a Obj, ga: usize, gb: usize) -> CR<usize> {
        let ncells = self.ncells;
        let rel = p.get("relation").and_then(|v| v.as_str()).unwrap_or("");
        let d = self.affine(&[(ga, 1.0), (gb, -1.0)], 0.0)?;
        self.ops[d - ncells].finite = true;
        let q = self.facts[d];
        let scale = match q.grid {
            None => f64::INFINITY,
            Some(g) => 1.0 / g,
        };
        let short = scale.is_finite() && scale <= pow2(127) && jmax(q.min.abs(), q.max.abs()) <= 16777216.0 * grid_num(q.grid);
        let epsilon: Option<f64> = match p.get("epsilon") {
            None => None,
            other => Some(number_val(other)?),
        };
        need!(
            match epsilon {
                None => true,
                Some(e) => e > 0.0 && f(1.0 / e).is_finite(),
            },
            "허용 폭 e는 역수가 유한한 f32 양수여야 합니다."
        );
        let approximate = !short && epsilon.is_some();
        let nw: usize;
        if approximate {
            let e = epsilon.unwrap_or(1.0);
            let gain = f(1.0 / e);
            need!(f(jmax(q.min.abs(), q.max.abs()) * gain).is_finite(), "허용 폭에 비해 비교 범위가 너무 큽니다.");
            // 1-relu(1-relu(d/e)): clips large positives to 0..1 without cancellation
            let mut t: Vec<(usize, f64)> = Vec::new();
            if rel == ">" {
                let c1 = self.clipped(d, 1.0, gain)?;
                t.push((c1, -1.0));
            } else {
                let c1 = self.clipped(d, -1.0, gain)?;
                t.push((c1, 1.0));
            }
            if rel == "==" {
                let c2 = self.clipped(d, 1.0, gain)?;
                t.push((c2, 1.0));
            }
            let b = if rel == ">" { 1.0 } else if rel == "==" { -1.0 } else { 0.0 };
            nw = self.emit(Kind::Boolean, &t, b, &[], 0.0, &[], false)?;
        } else if short {
            let mut t: Vec<(usize, f64)>;
            if rel == ">" {
                t = self.pair(d, 1.0, scale)?;
            } else {
                t = self.pair(d, -1.0, scale)?.into_iter().map(|(w, k)| (w, -k)).collect();
                if rel == "==" {
                    let more: Vec<(usize, f64)> = self.pair(d, 1.0, scale)?.into_iter().map(|(w, k)| (w, -k)).collect();
                    t.extend(more);
                }
            }
            nw = self.affine(&t, if rel == ">" { 0.0 } else { 1.0 })?;
        } else {
            let score;
            if rel == ">" {
                score = self.positive(d, 1.0)?;
            } else {
                let mut t = vec![(self.positive(d, -1.0)?, -1.0)];
                if rel == "==" {
                    let pp = self.positive(d, 1.0)?;
                    t.push((pp, -1.0));
                }
                score = self.affine(&t, 1.0)?;
            }
            nw = self.emit(Kind::Boolean, &[(score, 1.0)], 0.0, &[], 0.0, &[], false)?;
        }
        self.facts[nw] = Fact { min: 0.0, max: 1.0, grid: Some(1.0), constant: None };
        let o = &mut self.ops[nw - ncells];
        o.short_compare = Some(short);
        o.approximate_compare = approximate;
        Ok(nw)
    }

    fn branch(&self, p: &Obj, key: &str, value: usize, truth: bool) -> CR<Fact> {
        let mut q = self.facts[value];
        let id = p.get(key);
        let cond = match p.get("condition") {
            Some(Value::String(s)) => s,
            _ => return Err(ce("Cannot read properties of undefined (reading 'op')")),
        };
        let test = &self.parts[*self.part_idx.get(cond).ok_or_else(|| ce("Cannot read properties of undefined (reading 'op')"))?];
        let is_compare = test.get("op").and_then(|v| v.as_str()) == Some("compare");
        if is_compare && test.get("epsilon").is_none() && test.get("a").is_some() && test.get("a") == id {
            let b_part = match test.get("b") {
                Some(Value::String(s)) => self.part_idx.get(s).map(|&i| &self.parts[i]),
                _ => None,
            };
            let b_part = b_part.ok_or_else(|| ce("Cannot read properties of undefined (reading 'op')"))?;
            if b_part.get("op").and_then(|v| v.as_str()) == Some("constant") {
                let k = number_val(b_part.get("value"))?;
                let step = q.grid;
                let step_hit = match step {
                    Some(s) => s != 0.0 && !s.is_nan() && k % s == 0.0,
                    None => false,
                };
                let s = step.unwrap_or(0.0);
                match test.get("relation").and_then(|v| v.as_str()) {
                    Some(">=") => {
                        if truth {
                            q.min = jmax(q.min, k);
                        } else {
                            q.max = jmin(q.max, if step_hit { k - s } else { k });
                        }
                    }
                    Some(">") => {
                        if truth {
                            q.min = jmax(q.min, if step_hit { k + s } else { k });
                        } else {
                            q.max = jmin(q.max, k);
                        }
                    }
                    _ => {
                        if truth {
                            q.min = jmax(q.min, k);
                            q.max = jmin(q.max, k);
                        }
                    }
                }
            }
        }
        Ok(q)
    }

    fn clipped(&mut self, d: usize, sign: f64, gain: f64) -> CR<usize> {
        let inner = self.relu(&[(d, sign * gain)], 0.0)?;
        self.relu(&[(inner, -1.0)], 1.0)
    }

    fn pair(&mut self, d: usize, sign: f64, scale: f64) -> CR<Vec<(usize, f64)>> {
        let a = self.relu(&[(d, sign * scale)], 0.0)?;
        let b = self.relu(&[(d, sign * scale)], -1.0)?;
        Ok(vec![(a, 1.0), (b, -1.0)])
    }
}

/// Groups operations by depth into layers with CSR rows (left row, gate row for reglu/index). `Layer::ops` are indices into `ops`.
pub(crate) fn build_layers(ops: &[Op]) -> Vec<Layer> {
    let max_depth = ops.iter().map(|o| o.depth).max().unwrap_or(0);
    let mut by_depth: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, o) in ops.iter().enumerate() {
        by_depth.entry(o.depth).or_default().push(i);
    }
    let mut layers = Vec::new();
    for d in 1..=max_depth {
        let group = match by_depth.get(&d) {
            Some(g) if !g.is_empty() => g,
            _ => continue,
        };
        let mut offsets: Vec<u32> = vec![0];
        let mut columns: Vec<u32> = Vec::new();
        let mut weights: Vec<f32> = Vec::new();
        let mut biases: Vec<f32> = Vec::new();
        let mut left_rows = Vec::with_capacity(group.len());
        let mut gate_rows = Vec::with_capacity(group.len());
        let mut kinds: Vec<(Kind, usize)> = Vec::new();
        let row = |t: &[(usize, f32)], b: f32, offsets: &mut Vec<u32>, columns: &mut Vec<u32>, weights: &mut Vec<f32>, biases: &mut Vec<f32>| -> u32 {
            let i = biases.len() as u32;
            biases.push(b);
            for &(w, c) in t {
                columns.push(w as u32);
                weights.push(c);
            }
            offsets.push(columns.len() as u32);
            i
        };
        for &oi in group {
            let op = &ops[oi];
            let left = row(&op.terms, op.bias, &mut offsets, &mut columns, &mut weights, &mut biases);
            let gate = if matches!(op.kind, Kind::Reglu | Kind::Index) {
                row(&op.gate, op.gate_bias, &mut offsets, &mut columns, &mut weights, &mut biases) as i64
            } else {
                -1
            };
            left_rows.push(left);
            gate_rows.push(gate);
            match kinds.iter_mut().find(|(k, _)| *k == op.kind) {
                Some(e) => e.1 += 1,
                None => kinds.push((op.kind, 1)),
            }
        }
        layers.push(Layer { depth: d, ops: group.clone(), offsets, columns, weights, biases, left: left_rows, gate_row: gate_rows, kinds });
    }
    layers
}

fn str_of<'v>(o: &'v Value, k: &str) -> Option<&'v str> {
    o.as_object().and_then(|m| m.get(k)).and_then(|v| v.as_str())
}

/// `compile(json, disabled)` of web/hwcore.js.
pub fn compile(json: &Value, disabled: &[String]) -> CR<Program> {
    compile_inner(json, disabled, None)
}

// 글 회로에서 맞춤 연결이 필요할 때 기존 범위와 격자 추론 결과를 재사용한다.
pub(crate) type Ranges = HashMap<String, (f64, f64, Option<f64>)>;

pub(crate) fn infer_ranges(json: &Value) -> CR<Ranges> {
    let mut ranges = Ranges::new();
    compile_inner(json, &[], Some(&mut ranges))?;
    Ok(ranges)
}

fn compile_inner(json: &Value, disabled: &[String], ranges: Option<&mut Ranges>) -> CR<Program> {
    let top = json.as_object();
    let get = |k: &str| top.and_then(|m| m.get(k));
    let version_ok = matches!(get("version"), Some(Value::Number(n)) if nf64(n) == 1.0);
    let parts_in = match get("parts") {
        Some(Value::Array(a)) => Some(a),
        _ => None,
    };
    let cells_in = match get("cells") {
        Some(Value::Array(a)) => Some(a),
        _ => None,
    };
    let outputs_in = match get("outputs") {
        Some(Value::Array(a)) => Some(a),
        _ => None,
    };
    need!(
        version_ok && parts_in.is_some() && cells_in.is_some() && outputs_in.is_some(),
        "회로 JSON 판 또는 목록이 잘못됐습니다."
    );
    let (parts_in, cells_in, outputs_in) = (parts_in.unwrap(), cells_in.unwrap(), outputs_in.unwrap());
    let lowered = lower(parts_in)?;
    let mut part_objs: Vec<Obj> = Vec::with_capacity(lowered.len());
    let mut part_idx: HashMap<String, usize> = HashMap::with_capacity(lowered.len());
    for p in lowered {
        let ok = match &p {
            Value::Object(o) => match o.get("id") {
                Some(Value::String(s)) => !s.is_empty() && !part_idx.contains_key(s),
                _ => false,
            },
            _ => false,
        };
        need!(ok, "부품 이름이 비었거나 겹칩니다.");
        if let Value::Object(o) = p {
            if let Some(Value::String(s)) = o.get("id") {
                part_idx.insert(s.clone(), part_objs.len());
            }
            part_objs.push(o);
        }
    }
    let mut cx = Ctx {
        parts: &part_objs,
        part_idx: &part_idx,
        wire_of: vec![None; part_objs.len()],
        visiting: vec![false; part_objs.len()],
        ncells: 0,
        ops: Vec::new(),
        depth: Vec::new(),
        facts: Vec::new(),
        index_share: HashMap::new(),
    };
    let mut names: HashSet<String> = HashSet::new();
    let mut source: HashSet<String> = HashSet::new();
    let mut cells: Vec<CellInfo> = Vec::with_capacity(cells_in.len());
    let f32max = f32::MAX as f64;
    for cv in cells_in {
        let name = str_of(cv, "name");
        need!(matches!(name, Some(n) if !n.is_empty() && !names.contains(n)), "칸 이름이 비었거나 겹칩니다.");
        let name = name.unwrap_or("").to_string();
        names.insert(name.clone());
        let c = cv.as_object().expect("object checked above");
        let policy = match c.get("policy") {
            Some(Value::Number(n)) => Some(nf64(n)),
            _ => None,
        };
        need!(policy == Some(1.0) || policy == Some(3.0), "칸 정책은 입력 1 또는 기억 3입니다.");
        let policy: u8 = if policy == Some(1.0) { 1 } else { 3 };
        let cid = match c.get("id") {
            Some(Value::String(s)) => Some(s.clone()),
            _ => None,
        };
        let pidx = cid.as_ref().and_then(|s| part_idx.get(s).copied());
        let is_source = pidx.map(|i| part_objs[i].get("op").and_then(|v| v.as_str()) == Some("source")).unwrap_or(false);
        need!(is_source && !source.contains(cid.as_deref().unwrap_or("")), "칸에는 고유한 원천 부품이 필요합니다.");
        let cid = cid.unwrap_or_default();
        let min = match c.get("min") {
            None => -f32max,
            other => number_val(other)?,
        };
        let max = match c.get("max") {
            None => f32max,
            other => number_val(other)?,
        };
        let initial = match c.get("initial") {
            None => 0.0,
            other => number_val(other)?,
        };
        need!(min <= initial && initial <= max, "칸 처음값 또는 범위가 잘못됐습니다.");
        let i = source.len();
        source.insert(cid.clone());
        cx.wire_of[pidx.unwrap_or(0)] = Some(i);
        cx.depth.push(0);
        let grid_raw = c.get("grid");
        let grid_ok = match grid_raw {
            None => true,
            Some(Value::Number(n)) => {
                let g = nf64(n);
                g.is_finite() && g >= pow2(-149) && g <= pow2(127) && log2_is_integer(g)
            }
            _ => false,
        };
        need!(grid_ok, "칸 격자는 f32인 2의 거듭제곱 양수여야 합니다.");
        let grid: Option<f64> = match grid_raw {
            Some(Value::Number(n)) => Some(nf64(n)),
            _ => None,
        };
        need!(grid.map(|g| initial % g == 0.0).unwrap_or(true), "칸 처음값이 격자와 맞지 않습니다.");
        let off = disabled.iter().any(|d| *d == cid);
        cx.facts.push(if off {
            Fact { min: f64::NEG_INFINITY, max: f64::INFINITY, grid: None, constant: None }
        } else {
            Fact { min, max, grid, constant: None }
        });
        cells.push(CellInfo {
            id: cid,
            name,
            policy,
            min,
            max,
            initial,
            grid,
            wire: i,
            next_wire: 0,
            next_ref: c.get("next").cloned(),
        });
    }
    cx.ncells = cells.len();
    let mut onehot: Vec<(String, Vec<usize>)> = Vec::new();
    match get("onehot") {
        None => {}
        Some(v) if !truthy(v) => {}
        Some(Value::Array(groups)) => {
            for g in groups {
                let name = str_of(g, "name");
                let members = g.as_object().and_then(|m| m.get("members")).and_then(|m| m.as_array());
                let ok = match (name, members) {
                    (Some(_), Some(ms)) => {
                        let mut seen: Vec<&Value> = Vec::new();
                        let mut dup = false;
                        for m in ms {
                            if seen.iter().any(|x| same_value_zero(x, m)) {
                                dup = true;
                            }
                            seen.push(m);
                        }
                        !ms.is_empty() && !dup
                    }
                    _ => false,
                };
                need!(ok, "방향 입력 묶음이 잘못됐습니다.");
                let mut wires = Vec::new();
                for m in members.unwrap_or(&Vec::new()) {
                    let hit = match m {
                        Value::String(s) => cells.iter().find(|c| c.id == *s),
                        _ => None,
                    };
                    let good = matches!(hit, Some(c) if c.policy == 1 && c.min == 0.0 && c.max == 1.0 && c.grid == Some(1.0));
                    need!(good, "방향 입력은 0/1 정수 입력 칸이어야 합니다.");
                    wires.push(hit.map(|c| c.wire).unwrap_or(0));
                }
                let total = wires.iter().fold(0.0f64, |n, &w| n + cells[w].initial);
                need!(total == 1.0, "방향 입력 처음값은 정확히 하나만 1이어야 합니다.");
                onehot.push((name.unwrap_or("").to_string(), wires));
            }
        }
        Some(_) => return Err(ce("(json.onehot || []).map is not a function")),
    }
    // every part is checked and included in the network view
    for id in 0..part_objs.len() {
        if let Err(mut e) = cx.resolve(id) {
            let bid = part_objs[id].get("blockId").cloned();
            if !e.block_id.as_ref().map(truthy).unwrap_or(false) {
                e.block_id = bid;
            }
            return Err(e);
        }
    }
    for c in cells.iter_mut() {
        c.next_wire = if c.policy == 3 { cx.get_ref(c.next_ref.as_ref())? } else { c.wire };
    }
    // a memory declaration is only used for optimization when the next value provably keeps it
    let mut rejected: Vec<String> = Vec::new();
    for c in &cells {
        if c.policy == 3 && !disabled.iter().any(|d| *d == c.id) {
            let q = &cx.facts[c.next_wire];
            if q.min < c.min || q.max > c.max || c.grid.map(|g| !(grid_num(q.grid) >= g)).unwrap_or(false) {
                rejected.push(c.id.clone());
            }
        }
    }
    if !rejected.is_empty() {
        let mut next_disabled: Vec<String> = disabled.to_vec();
        for r in rejected {
            if !next_disabled.contains(&r) {
                next_disabled.push(r);
            }
        }
        return compile_inner(json, &next_disabled, ranges);
    }
    let mut out_names: HashSet<String> = HashSet::new();
    let mut outputs: Vec<(String, usize)> = Vec::with_capacity(outputs_in.len());
    for ov in outputs_in {
        let name = str_of(ov, "name");
        need!(matches!(name, Some(n) if !n.is_empty() && !out_names.contains(n)), "출력 이름이 비었거나 겹칩니다.");
        let name = name.unwrap_or("").to_string();
        out_names.insert(name.clone());
        let value = ov.as_object().and_then(|m| m.get("value"));
        let w = cx.get_ref(value)?;
        outputs.push((name, w));
    }
    if let Some(ranges) = ranges {
        for (id, &i) in &part_idx {
            if let Some(w) = cx.wire_of[i] {
                let q = cx.facts[w];
                ranges.insert(id.clone(), (q.min, q.max, q.grid));
            }
        }
    }
    let layers = build_layers(&cx.ops);
    // learned connections / adapters come from the original (not lowered) json
    let learned = match get("learnedConnections") {
        Some(Value::Array(a)) => a.len(),
        Some(Value::String(s)) => s.encode_utf16().count(),
        _ => 0,
    };
    let mut adapters = 0usize;
    let mut adapter_kinds: Vec<(String, usize)> = Vec::new();
    match get("adapters") {
        None | Some(Value::Null) => {}
        Some(v) if !truthy(v) => {}
        Some(Value::Array(a)) => {
            adapters = a.len();
            for v in a {
                let key = match v {
                    Value::Null => return Err(ce("Cannot read properties of null (reading 'kind')")),
                    Value::Object(o) => js_str(o.get("kind")),
                    _ => "undefined".to_string(),
                };
                match adapter_kinds.iter_mut().find(|(k, _)| *k == key) {
                    Some(e) => e.1 += 1,
                    None => adapter_kinds.push((key, 1)),
                }
            }
        }
        Some(_) => return Err(ce("(p.adapters || []).reduce is not a function")),
    }
    Ok(Program {
        cells,
        outputs,
        ops: cx.ops,
        layers,
        onehot,
        width: cx.depth.len(),
        disabled: disabled.to_vec(),
        learned,
        adapters,
        adapter_kinds,
        optimized: false,
        tables: Vec::new(),
    })
}

/// `network(program)` of tools/run_node.js
pub fn network_json(p: &Program) -> Value {
    let terms = |t: &[(usize, f32)]| Value::Array(t.iter().map(|&(w, k)| json!([w, hex(k)])).collect());
    let ops: Vec<Value> = p
        .ops
        .iter()
        .map(|o| {
            json!({
                "kind": o.kind.name(),
                "terms": terms(&o.terms),
                "bias": hex(o.bias),
                "gate": terms(&o.gate),
                "gateBias": hex(o.gate_bias),
                "candidates": o.candidates,
            })
        })
        .collect();
    let next: Vec<usize> = p.cells.iter().map(|c| c.next_wire).collect();
    let mut outputs = serde_json::Map::new();
    for (n, w) in &p.outputs {
        outputs.insert(n.clone(), json!(w));
    }
    json!({"ops": ops, "next": next, "outputs": Value::Object(outputs)})
}

/// `statistics(program)` of web/hwcore.js
pub fn statistics_json(p: &Program) -> Value {
    let mut m = serde_json::Map::new();
    if p.learned > 0 {
        m.insert("learnedConnections".into(), json!(p.learned));
    }
    m.insert("automaticConnections".into(), json!(p.adapters));
    let mut ck = serde_json::Map::new();
    for (k, n) in &p.adapter_kinds {
        ck.insert(k.clone(), json!(n));
    }
    m.insert("connectionKinds".into(), Value::Object(ck));
    m.insert("approximateComparisons".into(), json!(p.ops.iter().filter(|o| o.approximate_compare).count()));
    m.insert("layers".into(), json!(p.layers.len()));
    m.insert("weights".into(), json!(p.layers.iter().map(|l| l.weights.len()).sum::<usize>()));
    let by: Vec<Value> = p
        .layers
        .iter()
        .map(|l| {
            let mut kinds = serde_json::Map::new();
            for (k, n) in &l.kinds {
                kinds.insert(k.name().into(), json!(n));
            }
            json!({"depth": l.depth, "neurons": l.ops.len(), "rows": l.biases.len(), "kinds": Value::Object(kinds), "weights": l.weights.len()})
        })
        .collect();
    m.insert("byLayer".into(), Value::Array(by));
    Value::Object(m)
}

