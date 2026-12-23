//! Tick runner. Rules: docs/SPEC.md section 3, same as web/hwcore.js `advance`.
use crate::jsnum::{layer_sums, mul_gate};
use crate::{Circuit, HwError, Policy};
use std::borrow::Borrow;

const BIT_BIAS: f32 = 8388609.0;

fn run_err<T>(m: String) -> Result<T, HwError> {
    Err(HwError::Run(m))
}

/// `C` = `&Circuit` (borrowed) or `Rc<Circuit>` (owned, used by the wasm wrapper).
pub struct Runner<C: Borrow<Circuit>> {
    c: C,
    inputs: Vec<usize>,
    values: Vec<f32>,
    state: Vec<f32>,
    next: Vec<f32>,
    sums: Vec<f32>,
    tick: u64,
}

impl<C: Borrow<Circuit>> Runner<C> {
    pub fn new(c: C) -> Runner<C> {
        let cc: &Circuit = c.borrow();
        let max_rows = cc.layers.iter().map(|l| l.biases.len()).max().unwrap_or(0);
        Runner {
            inputs: cc.input_cells(),
            values: vec![0.0; cc.value_count],
            state: cc.cells.iter().map(|x| x.initial).collect(),
            next: vec![0.0; cc.cells.len()],
            sums: vec![0.0; max_rows],
            tick: 0,
            c,
        }
    }

    /// Number of input cells (length of the `input` slice of `advance`).
    pub fn input_count(&self) -> usize {
        self.inputs.len()
    }

    pub fn reset(&mut self) {
        for (s, c) in self.state.iter_mut().zip(&self.c.borrow().cells) {
            *s = c.initial;
        }
        self.tick = 0;
    }

    pub fn tick(&self) -> u64 {
        self.tick
    }

    pub fn output_count(&self) -> usize {
        self.c.borrow().outputs.len()
    }

    /// Values of all cells in this tick (after inputs were put in).
    pub fn cells(&self) -> &[f32] {
        &self.values[..self.c.borrow().cells.len()]
    }

    /// State written back for the next tick.
    pub fn next_cells(&self) -> &[f32] {
        &self.state
    }

    pub fn output(&self, i: usize) -> f32 {
        self.values[self.c.borrow().outputs[i].pos as usize]
    }

    /// One tick. `input[i]` = value of the i-th input cell, `None` keeps the stored value.
    /// Does not allocate.
    pub fn advance(&mut self, input: &[Option<f32>]) -> Result<u64, HwError> {
        self.prepare(input)?;
        Ok(self.commit())
    }

    // 여러 회로를 묶으면 모두 성공할 때까지 다음 상태를 확정하지 않는다.
    pub(crate) fn prepare(&mut self, input: &[Option<f32>]) -> Result<(), HwError> {
        let c: &Circuit = self.c.borrow();
        if input.len() != self.inputs.len() {
            return run_err("input list length differs".into());
        }
        // 1. cell values (inputs put in), range checks
        let mut io = 0usize;
        for (j, cell) in c.cells.iter().enumerate() {
            let mut v = self.state[j];
            if cell.policy == Policy::Input {
                if let Some(x) = input[io] {
                    v = x;
                }
                io += 1;
            }
            if !(v >= cell.min && v <= cell.max) {
                return run_err(format!("cell out of range: {}", cell.name));
            }
            if cell.bit && !(v == 0.0 || v == 1.0) {
                return run_err(format!("cell is not an exact 0/1 bit: {}", cell.name));
            }
            self.values[j] = v;
        }
        // 2. layers
        let mut base = c.source_count;
        for l in &c.layers {
            let rows = l.biases.len();
layer_sums(&l.biases, &l.offsets, &l.src, &l.weights, &self.values, &mut self.sums[..rows]);
            for j in 0..l.out_n {
                let mut v = self.sums[j];
                match l.kinds[j] {
                    1 => {
                        let g = self.sums[l.aux[j] as usize];
                        let g = if g > 0.0 || g.is_nan() { g } else { 0.0 };
                        v = mul_gate(v, g);
                    }
                    2 => v = (v + BIT_BIAS) - BIT_BIAS,
                    3 => {
                        let idx = self.sums[l.aux[j] as usize];
                        let k = l.read_ix[j] as usize;
                        let (s, e) = l.read_range[k];
                        let cand = &l.cands[s as usize..e as usize];
                        let flags = l.read_flags[k];
                        let fl = (idx as f64).floor();
                        v = if fl.is_nan() {
                            f32::NAN
                        } else if fl < 0.0 {
                            if flags & 1 != 0 { 0.0 } else { self.values[cand[0] as usize] }
                        } else if fl > (cand.len() - 1) as f64 {
                            if flags & 2 != 0 { 0.0 } else { self.values[cand[cand.len() - 1] as usize] }
                        } else {
                            self.values[cand[fl as usize] as usize]
                        };
                    }
                    _ => {}
                }
                self.values[base + j] = v;
            }
            base += l.out_n;
        }
        // 3. next state
        for (j, cell) in c.cells.iter().enumerate() {
            let v = self.values[cell.next_pos as usize];
            if !(v.is_finite() && v >= cell.min && v <= cell.max) {
                return run_err(format!("next cell out of range: {}", cell.name));
            }
            if cell.bit && !(v == 0.0 || v == 1.0) {
                return run_err(format!("next cell is not an exact 0/1 bit: {}", cell.name));
            }
            self.next[j] = v;
        }
        Ok(())
    }

    pub(crate) fn commit(&mut self) -> u64 {
        std::mem::swap(&mut self.state, &mut self.next);
        self.tick += 1;
        self.tick
    }
}
