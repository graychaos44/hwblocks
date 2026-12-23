//! 실행기는 Program을 직접 소유합니다.
//! 시제품: 같은 Program 을 N개 복제본에 한 번에 돌리는 묶음 실행기. 값은 [선][복제본] 배열.
//! prun.rs 의 step_inner 와 같은 계산 순서를 복제본마다 지켜 비트가 같게 한다(incr, table 패스는 안 씀).
use hwcore::{Kind, Program};

pub struct Batch {
    pub p: Program,
    pub n: usize,
    pub inputs: Vec<usize>,
    state: Vec<f32>,  // [칸][복제본]
    next: Vec<f32>,
    pub values: Vec<f32>, // [선][복제본]
    sums: Vec<f32>,   // [행][복제본]
}

fn mul_gate(v: f32, g: f32) -> f32 {
    let r = v * g;
    if r.is_nan() && v.is_nan() && g.is_nan() { g } else { r }
}

impl Batch {
    pub fn new(p: Program, n: usize) -> Self {
        let inputs: Vec<usize> = p.cells.iter().enumerate().filter(|(_, c)| c.policy == 1).map(|(i, _)| i).collect();
        let rows = p.layers.iter().map(|l| l.biases.len()).max().unwrap_or(0);
        let (nc, width) = (p.cells.len(), p.width);
        let mut b = Batch { p, n, inputs, state: vec![0.0; nc * n], next: vec![0.0; nc * n],
            values: vec![0.0; width * n], sums: vec![0.0; rows * n] };
        b.reset_all();
        b
    }
    pub fn reset_all(&mut self) {
        for (j, c) in self.p.cells.iter().enumerate() {
            self.state[j * self.n..(j + 1) * self.n].fill(c.initial as f32);
        }
    }
    /// 입력 칸 번호 io 의 복제본 값 줄(길이 n)을 채울 자리.
    pub fn input_row(&mut self, io: usize) -> &mut [f32] {
        let j = self.inputs[io];
        &mut self.state[j * self.n..(j + 1) * self.n]
    }
    pub fn output_row(&self, k: usize) -> &[f32] {
        let w = self.p.outputs[k].1;
        &self.values[w * self.n..(w + 1) * self.n]
    }
    pub fn step(&mut self) -> Result<(), String> {
        let n = self.n;
        let p = &self.p;
        // 입력은 input_row 로 state 에 직접 넣는다(입력 칸은 다음값이 자기 자신이라 유지된다).
        for (j, c) in p.cells.iter().enumerate() {
            let src = &self.state[j * n..(j + 1) * n];
            for &v in src {
                let vd = v as f64;
                if !(vd >= c.min && vd <= c.max) { return Err(format!("칸 범위 밖: {}", c.name)); }
                if let Some(g) = c.grid { if vd % g != 0.0 { return Err(format!("칸 격자와 맞지 않습니다: {}", c.name)); } }
            }
            self.values[j * n..(j + 1) * n].copy_from_slice(src);
        }
        for (name, members) in &p.onehot {
            for i in 0..n {
                let t: f64 = members.iter().map(|&m| self.values[m * n + i] as f64).sum();
                if t != 1.0 { return Err(format!("방향 입력은 정확히 하나만 1이어야 합니다: {name}")); }
            }
        }
        for l in &p.layers {
            let rows = l.biases.len();
            for r in 0..rows {
                let (a, b) = (l.offsets[r] as usize, l.offsets[r + 1] as usize);
                let (vals, sums) = (&self.values, &mut self.sums[r * n..(r + 1) * n]);
                sums.fill(l.biases[r]);
                for k in a..b {
                    let w = l.weights[k];
                    let col = &vals[l.columns[k] as usize * n..(l.columns[k] as usize + 1) * n];
                    for (s, &x) in sums.iter_mut().zip(col) { *s += w * x; }
                }
                // NaN 이 나온 복제본만 노드 규칙으로 다시 더한다(prun 의 layer_sums_nan 과 같음).
                for i in 0..n {
                    if sums[i].is_nan() {
                        let mut v = l.biases[r];
                        for k in a..b {
                            let pr = l.weights[k] * vals[l.columns[k] as usize * n + i];
                            let r2 = v + pr;
                            v = if r2.is_nan() && v.is_nan() && pr.is_nan() { pr } else { r2 };
                        }
                        sums[i] = v;
                    }
                }
            }
            for (j, &oi) in l.ops.iter().enumerate() {
                let op = &p.ops[oi];
                let left = l.left[j] as usize;
                // 종류 분기를 복제본 반복 밖으로 뺀다(같은 프로그램, 여러 자료).
                let src: Vec<f32>;
                let lv = &self.sums[left * n..(left + 1) * n];
                if op.finite && lv.iter().any(|v| !v.is_finite()) { return Err("비교 차이가 f32 범위를 넘었습니다.".into()); }
                if let Some(bc) = op.bit_condition {
                    if self.values[bc * n..(bc + 1) * n].iter().any(|&x| !(x == 0.0 || x == 1.0)) { return Err("고르기 조건은 0 또는 1이어야 합니다.".into()); }
                }
                match op.kind {
                    Kind::Affine => { src = lv.to_vec(); }
                    Kind::Boolean => { src = lv.iter().map(|&v| (v + 8388609.0f32) - 8388609.0f32).collect(); }
                    Kind::Reglu => {
                        let g = &self.sums[l.gate_row[j] as usize * n..(l.gate_row[j] as usize + 1) * n];
                        src = lv.iter().zip(g).map(|(&v, &g)| mul_gate(v, if g > 0.0 || g.is_nan() { g } else { 0.0 })).collect();
                    }
                    Kind::Index => {
                        let g = &self.sums[l.gate_row[j] as usize * n..(l.gate_row[j] as usize + 1) * n];
                        let size = op.candidates.len();
                        src = (0..n).map(|i| {
                            let f = (g[i] as f64).floor();
                            if f.is_nan() { f32::NAN } else {
                                let idx = if f < 0.0 { 0 } else if f > (size - 1) as f64 { size - 1 } else { f as usize };
                                self.values[op.candidates[idx] * n + i]
                            }
                        }).collect();
                    }
                    Kind::Table => return Err("시제품은 table 패스를 지원하지 않습니다".into()),
                }
                self.values[op.wire * n..(op.wire + 1) * n].copy_from_slice(&src);
            }
        }
        for (j, c) in p.cells.iter().enumerate() {
            for i in 0..n {
                let v = self.values[c.next_wire * n + i];
                let vd = v as f64;
                if !(v.is_finite() && vd >= c.min && vd <= c.max) { return Err(format!("다음 칸 범위 밖: {}", c.name)); }
                if c.grid == Some(1.0) && vd % 1.0 != 0.0 { return Err(format!("다음 정수 칸에 소수가 있습니다: {}", c.name)); }
                self.next[j * n + i] = v;
            }
        }
        std::mem::swap(&mut self.state, &mut self.next);
        Ok(())
    }
}
