//! Pass `incr`: incremental evaluation. After one full tick the values of all wires are kept; in the next tick only the
//! operations that read a changed wire are recomputed, and a result that comes out with the same bits does not wake its readers.
//! Same bits as the full evaluation, same checks and messages (an operation that is not recomputed has the same inputs as in
//! the tick where its checks passed). Within a layer the dirty operations run in operation order, so with several failing
//! checks the first reported error is the same as in the full evaluation. After an error the next tick is a full one.
use crate::compile::{Kind, Program};
use crate::jsnum::{mul_gate, row_sum_one};

pub struct Incr {
    /// wire -> operations (indices into `Program::ops`) that read it as a term, gate term or candidate (CSR)
    fan_off: Vec<u32>,
    fan: Vec<u32>,
    /// operation -> (layer, position inside the layer)
    loc: Vec<(u32, u32)>,
    dirty: Vec<bool>,
    /// per layer: dirty positions
    work: Vec<Vec<u32>>,
    full: bool,
    /// counters
    pub ticks: u64,
    pub recomputed: u64,
    pub woken: u64,
}

impl Incr {
    pub fn new(p: &Program) -> Incr {
        let n_ops = p.ops.len();
        let mut loc = vec![(0u32, 0u32); n_ops];
        for (li, l) in p.layers.iter().enumerate() {
            for (j, &oi) in l.ops.iter().enumerate() {
                loc[oi] = (li as u32, j as u32);
            }
        }
        let mut count = vec![0u32; p.width + 1];
        let readers = |oi: usize, f: &mut dyn FnMut(usize)| {
            let op = &p.ops[oi];
            for &(w, _) in op.terms.iter().chain(op.gate.iter()) {
                f(w);
            }
            for &w in &op.candidates {
                f(w);
            }
        };
        for oi in 0..n_ops {
            readers(oi, &mut |w| count[w] += 1);
        }
        let mut fan_off = vec![0u32; p.width + 1];
        for w in 0..p.width {
            fan_off[w + 1] = fan_off[w] + count[w];
        }
        let mut fill = fan_off.clone();
        let mut fan = vec![0u32; fan_off[p.width] as usize];
        for oi in 0..n_ops {
            readers(oi, &mut |w| {
                fan[fill[w] as usize] = oi as u32;
                fill[w] += 1;
            });
        }
        Incr { fan_off, fan, loc, dirty: vec![false; n_ops], work: vec![Vec::new(); p.layers.len()], full: true, ticks: 0, recomputed: 0, woken: 0 }
    }

    pub fn needs_full(&self) -> bool {
        self.full
    }

    pub fn mark_full(&mut self) {
        self.full = true;
        for w in self.work.iter_mut() {
            w.clear();
        }
        self.dirty.iter_mut().for_each(|d| *d = false);
    }

    pub fn full_done(&mut self) {
        self.full = false;
        self.ticks += 1;
    }

    pub fn info(&self) -> String {
        format!(
            "{{\"incremental_ticks\":{},\"ops_recomputed\":{},\"ops_woken\":{},\"recomputed_per_tick\":{:.1}}}",
            self.ticks,
            self.recomputed,
            self.woken,
            if self.ticks > 1 { self.recomputed as f64 / (self.ticks - 1) as f64 } else { 0.0 }
        )
    }

    #[inline(always)]
    fn wake(&mut self, w: usize) {
        let (a, b) = (self.fan_off[w] as usize, self.fan_off[w + 1] as usize);
        for k in a..b {
            let oi = self.fan[k] as usize;
            if !self.dirty[oi] {
                self.dirty[oi] = true;
                let (li, j) = self.loc[oi];
                self.work[li as usize].push(j);
            }
        }
    }

    /// One incremental tick; `changed` = cell wires whose value changed.
    pub fn run(&mut self, p: &Program, values: &mut [f32], changed: &[u32]) -> Result<(), String> {
        self.ticks += 1;
        for &w in changed {
            self.wake(w as usize);
        }
        for li in 0..p.layers.len() {
            if self.work[li].is_empty() {
                continue;
            }
            let l = &p.layers[li];
            let mut list = std::mem::take(&mut self.work[li]);
            list.sort_unstable();
            let mut err: Option<String> = None;
            for &j in &list {
                let j = j as usize;
                let oi = l.ops[j];
                self.dirty[oi] = false;
                if err.is_some() {
                    continue;
                }
                self.recomputed += 1;
                let op = &p.ops[oi];
                let lr = l.left[j] as usize;
                let (a, b) = (l.offsets[lr] as usize, l.offsets[lr + 1] as usize);
                let mut v = row_sum_one(l.biases[lr], &l.weights[a..b], &l.columns[a..b], values);
                if op.finite && !v.is_finite() {
                    err = Some("비교 차이가 f32 범위를 넘었습니다.".into());
                    continue;
                }
                if let Some(bc) = op.bit_condition {
                    let x = values[bc];
                    if !(x == 0.0 || x == 1.0) {
                        err = Some("고르기 조건은 0 또는 1이어야 합니다.".into());
                        continue;
                    }
                }
                match op.kind {
                    Kind::Affine => {}
                    Kind::Table => v = p.tables[op.table as usize].eval(values)?,
                    Kind::Reglu | Kind::Index => {
                        let gr = l.gate_row[j] as usize;
                        let (ga, gb) = (l.offsets[gr] as usize, l.offsets[gr + 1] as usize);
                        let g = row_sum_one(l.biases[gr], &l.weights[ga..gb], &l.columns[ga..gb], values);
                        if op.kind == Kind::Reglu {
                            let gg = if g > 0.0 {
                                g
                            } else if g.is_nan() {
                                g
                            } else {
                                0.0
                            };
                            v = mul_gate(v, gg);
                        } else {
                            let n = (g as f64).floor();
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
                                values[op.candidates[idx]]
                            };
                        }
                    }
                    Kind::Boolean => v = (v + 8388609.0f32) - 8388609.0f32,
                }
                if values[op.wire].to_bits() != v.to_bits() {
                    values[op.wire] = v;
                    self.woken += 1;
                    self.wake(op.wire);
                }
            }
            list.clear();
            self.work[li] = list;
            if let Some(e) = err {
                self.mark_full();
                return Err(e);
            }
        }
        Ok(())
    }
}
