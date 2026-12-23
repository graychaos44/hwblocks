//! Tick runner for a freshly compiled `Program`. Mirrors `createRunner(...).advance` of web/hwcore.js
//! (same checks, same messages), working on wire numbers instead of the packed `.hwc` layout.
use crate::compile::{Kind, Program};
use crate::jsnum::{layer_sums, mul_gate};
use serde_json::Value;
use std::borrow::Borrow;
use std::collections::HashSet;

/// `P` is `&Program` (borrowed, as in hwrun) or `Rc<Program>` (owned, as in the wasm wrapper).
pub struct ProgramRunner<P: Borrow<Program>> {
    p: P,
    inputs: Vec<usize>,
    names: HashSet<String>,
    state: Vec<f32>,
    next: Vec<f32>,
    values: Vec<f32>,
    sums: Vec<f32>,
    tick: u64,
    /// pass `incr`: recompute only what changed since the previous tick
    incr: Option<crate::incr::Incr>,
    /// cell wires whose value changed in this tick (only filled when `incr` is on)
    changed: Vec<u32>,
}

fn input_number(v: Option<&Value>) -> Result<f32, String> {
    if let Some(Value::Number(n)) = v {
        let x = crate::jsnum::nf64(n);
        let r = x as f32;
        if x.is_finite() && r.is_finite() {
            return Ok(r);
        }
    }
    Err("유한한 f32 숫자가 필요합니다.".to_string())
}

impl<P: Borrow<Program>> ProgramRunner<P> {
    pub fn new(p: P) -> ProgramRunner<P> {
        let q: &Program = p.borrow();
        let inputs: Vec<usize> = q.cells.iter().enumerate().filter(|(_, c)| c.policy == 1).map(|(i, _)| i).collect();
        let names = inputs.iter().map(|&i| q.cells[i].name.clone()).collect();
        let max_rows = q.layers.iter().map(|l| l.biases.len()).max().unwrap_or(0);
        let state = q.cells.iter().map(|c| c.initial as f32).collect();
        let (nc, width) = (q.cells.len(), q.width);
        ProgramRunner { p, inputs, names, state, next: vec![0.0; nc], values: vec![0.0; width], sums: vec![0.0; max_rows], tick: 0, incr: None, changed: Vec::new() }
    }

    /// Opt-in pass `incr`: after the first (full) tick only operations whose inputs changed are recomputed. Same bits and errors.
    pub fn enable_incr(&mut self) {
        let q: &Program = self.p.borrow();
        self.incr = Some(crate::incr::Incr::new(q));
    }

    /// Short JSON text with counters of the active pass (None when no pass is on).
    pub fn accel_info(&self) -> Option<String> {
        self.incr.as_ref().map(|i| i.info())
    }

    /// Number of input cells (policy 1), in cell order.
    pub fn input_count(&self) -> usize {
        self.inputs.len()
    }

    /// Back to the initial cell values and tick 0 (like `reset()` of createRunner).
    pub fn reset(&mut self) {
        let q: &Program = self.p.borrow();
        for (j, c) in q.cells.iter().enumerate() {
            self.state[j] = c.initial as f32;
        }
        self.tick = 0;
    }

    /// All wire values of the last tick.
    pub fn values(&self) -> &[f32] {
        &self.values
    }

    pub fn cells(&self) -> &[f32] {
        let n = self.p.borrow().cells.len();
        &self.values[..n]
    }

    pub fn next_cells(&self) -> &[f32] {
        &self.state
    }

    pub fn output_count(&self) -> usize {
        self.p.borrow().outputs.len()
    }

    pub fn output(&self, i: usize) -> f32 {
        self.values[self.p.borrow().outputs[i].1]
    }

    /// One tick. `input` is a JSON tick: an array (one value per input cell) or an object (by name).
    pub fn advance(&mut self, input: &Value) -> Result<u64, String> {
        match input {
            Value::Array(a) => {
                if a.len() != self.inputs.len() {
                    return Err("입력 목록 길이가 다릅니다.".into());
                }
                self.step(|io, _| Some(input_number(a.get(io))))
            }
            Value::Object(m) => {
                for k in m.keys() {
                    if !self.names.contains(k.as_str()) {
                        return Err("모르는 입력 이름입니다.".into());
                    }
                }
                self.step(|_, name| m.get(name).map(|x| input_number(Some(x))))
            }
            _ => Err("입력 객체가 필요합니다.".into()),
        }
    }

    /// One tick with an input list given as f64 (one value per input cell), the way a JS Float64Array arrives.
    pub fn advance_f64(&mut self, input: &[f64]) -> Result<u64, String> {
        if input.len() != self.inputs.len() {
            return Err("입력 목록 길이가 다릅니다.".into());
        }
        self.step(|io, _| {
            Some(match input.get(io) {
                Some(&x) if x.is_finite() && (x as f32).is_finite() => Ok(x as f32),
                _ => Err("유한한 f32 숫자가 필요합니다.".to_string()),
            })
        })
    }

    /// One tick with an input list given as f32 (one value per input cell). Used by the benches.
    pub fn advance_f32(&mut self, input: &[f32]) -> Result<u64, String> {
        if input.len() != self.inputs.len() {
            return Err("입력 목록 길이가 다릅니다.".into());
        }
        self.step(|io, _| Some(Ok(input[io])))
    }

    /// `get(io, name)`: the new value of input cell number `io` (`None` = keep the old value).
    fn step<F: Fn(usize, &str) -> Option<Result<f32, String>>>(&mut self, get: F) -> Result<u64, String> {
        let r = self.step_inner(get);
        if r.is_err() {
            if let Some(i) = self.incr.as_mut() {
                i.mark_full(); // values may be half updated: the next tick computes everything again
            }
        }
        r
    }

    fn step_inner<F: Fn(usize, &str) -> Option<Result<f32, String>>>(&mut self, get: F) -> Result<u64, String> {
        let p: &Program = self.p.borrow();
        let track = self.incr.as_ref().map_or(false, |i| !i.needs_full());
        self.changed.clear();
        let mut io = 0usize;
        for (j, c) in p.cells.iter().enumerate() {
            let mut v = self.state[j];
            if c.policy == 1 {
                if let Some(r) = get(io, &c.name) {
                    v = r?;
                }
                io += 1;
            }
            let vd = v as f64;
            if !(vd >= c.min && vd <= c.max) {
                return Err(format!("칸 범위 밖: {}", c.name));
            }
            if let Some(g) = c.grid {
                if vd % g != 0.0 {
                    return Err(format!("칸 격자와 맞지 않습니다: {}", c.name));
                }
            }
            if track && self.values[j].to_bits() != v.to_bits() {
                self.changed.push(j as u32);
            }
            self.values[j] = v;
        }
        for (name, members) in &p.onehot {
            let mut total = 0.0f64;
            for &m in members {
                total += self.values[m] as f64;
            }
            if total != 1.0 {
                return Err(format!("방향 입력은 정확히 하나만 1이어야 합니다: {name}"));
            }
        }
        if track {
            let inc = self.incr.as_mut().expect("incr");
            inc.run(p, &mut self.values, &self.changed)?;
        } else {
            for l in &p.layers {
                let rows = l.biases.len();
    layer_sums(&l.biases, &l.offsets, &l.columns, &l.weights, &self.values, &mut self.sums[..rows]);
                for (j, &oi) in l.ops.iter().enumerate() {
                    let op = &p.ops[oi];
                    let mut v = self.sums[l.left[j] as usize];
                    if op.finite && !v.is_finite() {
                        return Err("비교 차이가 f32 범위를 넘었습니다.".into());
                    }
                    if let Some(bc) = op.bit_condition {
                        let x = self.values[bc];
                        if !(x == 0.0 || x == 1.0) {
                            return Err("고르기 조건은 0 또는 1이어야 합니다.".into());
                        }
                    }
                    match op.kind {
                        Kind::Reglu => {
                            let g = self.sums[l.gate_row[j] as usize];
                            let gg = if g > 0.0 {
                                g
                            } else if g.is_nan() {
                                g
                            } else {
                                0.0
                            };
                            v = mul_gate(v, gg);
                        }
                        Kind::Boolean => v = (v + 8388609.0f32) - 8388609.0f32,
                        Kind::Index => {
                            let n = (self.sums[l.gate_row[j] as usize] as f64).floor();
                            let size = op.candidates.len();
                            v = if n.is_nan() {
                                f32::NAN
                            } else {
                                let idx = if n < 0.0 {
                                    0
                                } else if n > (size - 1) as f64 {
                                    size - 1
                                } else {
                                    n as usize
                                };
                                self.values[op.candidates[idx]]
                            };
                        }
                        Kind::Affine => {}
                        Kind::Table => v = p.tables[op.table as usize].eval(&mut self.values)?,
                    }
                    self.values[op.wire] = v;
                }
            }
            if let Some(inc) = self.incr.as_mut() {
                inc.full_done();
            }
        }
        for (j, c) in p.cells.iter().enumerate() {
            let v = self.values[c.next_wire];
            let vd = v as f64;
            if !(v.is_finite() && vd >= c.min && vd <= c.max) {
                return Err(format!("다음 칸 범위 밖: {}", c.name));
            }
            if c.grid == Some(1.0) && vd % 1.0 != 0.0 {
                return Err(format!("다음 정수 칸에 소수가 있습니다: {}", c.name));
            }
            self.next[j] = v;
        }
        std::mem::swap(&mut self.state, &mut self.next);
        self.tick += 1;
        Ok(self.tick)
    }
}
