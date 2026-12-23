//! Pass `table`: pattern tables. A region is the exclusive cone (maximal fanout-free cone) of a root operation whose value depends on at
//! most K source cells. The tables map the values of those cells (bit patterns) to the root value; they are learned from a training
//! stream (frequency ranked, the most frequent patterns up to a capacity). At run time the region is replaced by one `Kind::Table`
//! operation: a hit copies the stored value, a pattern that was never seen runs the original operations of the region, so the result is
//! always the bits of the plain program. Hits skip the run-time checks of the region operations; that is safe because the region value
//! and all its checks are functions of the key cells only and every stored pattern completed a training tick without error.
use crate::compile::{build_layers, Kind, Op, Program};
use crate::jsnum::{mul_gate, row_sum_one};
use crate::prun::ProgramRunner;
use serde_json::Value;
use std::cell::Cell;
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct TableCfg {
    /// largest number of source cells a region may depend on
    pub max_cells: usize,
    /// smallest number of operations a region must replace
    pub min_ops: usize,
    /// most patterns kept per region
    pub capacity: usize,
    /// key = the non-constant frontier wires of the region (at most `max_cells` of them) instead of the source cells it depends on
    pub frontier: bool,
}

impl Default for TableCfg {
    fn default() -> Self {
        TableCfg { max_cells: 8, min_ops: 3, capacity: 4096, frontier: true }
    }
}

#[derive(Debug, Clone, Default)]
pub struct TableStats {
    pub regions: usize,
    pub ops_replaced: usize,
    pub ops_before: usize,
    pub ops_after: usize,
    pub entries: usize,
    pub train_ticks: usize,
    pub candidate_roots: usize,
    pub largest_region: usize,
    pub max_cells: usize,
}

/// One region and its table.
#[derive(Debug, Clone)]
pub struct TableUnit {
    /// key cells (wires)
    pub support: Vec<usize>,
    /// original operations of the region in evaluation order, root last
    pub members: Vec<Op>,
    pub root: usize,
    k: usize,
    keys: Vec<u32>,
    vals: Vec<f32>,
    slots: Vec<u32>,
    pub hits: Cell<u64>,
    pub misses: Cell<u64>,
}

#[inline(always)]
fn hash(key: &[u32]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &w in key {
        h = (h ^ w as u64).wrapping_mul(0x9E3779B97F4A7C15);
        h ^= h >> 29;
    }
    h
}

impl TableUnit {
    fn new(support: Vec<usize>, members: Vec<Op>, root: usize, entries: &[(Vec<u32>, f32)]) -> TableUnit {
        let k = support.len();
        let mut size = 16usize;
        while size < entries.len() * 2 {
            size *= 2;
        }
        let mut u = TableUnit { support, members, root, k, keys: Vec::with_capacity(entries.len() * k), vals: Vec::with_capacity(entries.len()), slots: vec![0; size], hits: Cell::new(0), misses: Cell::new(0) };
        for (key, v) in entries {
            let mut i = (hash(key) as usize) & (size - 1);
            while u.slots[i] != 0 {
                i = (i + 1) & (size - 1);
            }
            u.keys.extend_from_slice(key);
            u.vals.push(*v);
            u.slots[i] = u.vals.len() as u32;
        }
        u
    }

    pub fn entries(&self) -> usize {
        self.vals.len()
    }

    #[inline(always)]
    fn lookup(&self, key: &[u32]) -> Option<f32> {
        let mask = self.slots.len() - 1;
        let mut i = (hash(key) as usize) & mask;
        loop {
            let s = self.slots[i];
            if s == 0 {
                return None;
            }
            let e = (s - 1) as usize;
            if &self.keys[e * self.k..(e + 1) * self.k] == key {
                return Some(self.vals[e]);
            }
            i = (i + 1) & mask;
        }
    }

    /// Value of the region root for the current cell values: table hit, or the original operations.
    #[inline]
    pub fn eval(&self, values: &mut [f32]) -> Result<f32, String> {
        let mut key = [0u32; 8];
        for (i, &c) in self.support.iter().enumerate() {
            key[i] = values[c].to_bits();
        }
        if let Some(v) = self.lookup(&key[..self.k]) {
            self.hits.set(self.hits.get() + 1);
            return Ok(v);
        }
        self.misses.set(self.misses.get() + 1);
        // inner operations leave scratch values behind; the root value is returned, not stored (the caller compares it with the old
        // value of the root wire to see whether the readers must wake up)
        let (root, inner) = self.members.split_last().expect("region has a root");
        for m in inner {
            let v = eval_op(m, values)?;
            values[m.wire] = v;
        }
        eval_op(root, values)
    }
}

fn sum_terms(bias: f32, t: &[(usize, f32)], values: &[f32]) -> f32 {
    let mut v = bias;
    for &(w, k) in t {
        v += k * values[w];
    }
    if v.is_nan() {
        let mut v = bias;
        for &(w, k) in t {
            let p = k * values[w];
            let r = v + p;
            v = if r.is_nan() && v.is_nan() && p.is_nan() { p } else { r };
        }
        return v;
    }
    v
}

/// One operation evaluated on its own terms (same arithmetic, checks and messages as the layered runner).
pub fn eval_op(op: &Op, values: &[f32]) -> Result<f32, String> {
    let mut v = sum_terms(op.bias, &op.terms, values);
    if op.finite && !v.is_finite() {
        return Err("비교 차이가 f32 범위를 넘었습니다.".into());
    }
    if let Some(bc) = op.bit_condition {
        let x = values[bc];
        if !(x == 0.0 || x == 1.0) {
            return Err("고르기 조건은 0 또는 1이어야 합니다.".into());
        }
    }
    match op.kind {
        Kind::Affine | Kind::Table => {}
        Kind::Reglu => {
            let g = sum_terms(op.gate_bias, &op.gate, values);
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
            let g = sum_terms(op.gate_bias, &op.gate, values);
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
    let _ = row_sum_one;
    Ok(v)
}

/// A region found by `plan`.
#[derive(Debug, Clone)]
pub struct Region {
    pub root: usize,
    /// operation indices (into `Program::ops`), ascending wire order, root last
    pub members: Vec<usize>,
    pub support: Vec<usize>,
    pub frontier: Vec<usize>,
}

/// Operations with a run-time check (compare difference must be finite, select condition must be 0/1) stay outside regions:
/// a region runs at the position of its root, so a check inside it could report its error later than the plain program does.
fn has_check(o: &Op) -> bool {
    o.finite || o.bit_condition.is_some()
}

pub fn plan(p: &Program, cfg: &TableCfg) -> (Vec<Region>, usize) {
    let ncells = p.cells.len();
    let words = (ncells + 63) / 64;
    let n = p.ops.len();
    let mut ord_of: Vec<u32> = vec![u32::MAX; p.width];
    for (i, o) in p.ops.iter().enumerate() {
        ord_of[o.wire] = i as u32;
    }
    let reads = |o: &Op, f: &mut dyn FnMut(usize)| {
        for &(w, _) in o.terms.iter().chain(o.gate.iter()) {
            f(w);
        }
        for &w in &o.candidates {
            f(w);
        }
    };
    // support bitsets (ops are in wire order, inputs first)
    let mut sup: Vec<u64> = vec![0; n * words.max(1)];
    for (i, o) in p.ops.iter().enumerate() {
        let mut acc = vec![0u64; words.max(1)];
        reads(o, &mut |w| {
            if w < ncells {
                acc[w / 64] |= 1u64 << (w % 64);
            } else if ord_of[w] != u32::MAX {
                let j = ord_of[w] as usize;
                for k in 0..words {
                    acc[k] |= sup[j * words + k];
                }
            }
        });
        for k in 0..words {
            sup[i * words + k] = acc[k];
        }
    }
    let pop = |i: usize| -> usize { (0..words).map(|k| sup[i * words + k].count_ones() as usize).sum() };
    // readers
    let mut readers: Vec<Vec<u32>> = vec![Vec::new(); p.width];
    for (i, o) in p.ops.iter().enumerate() {
        reads(o, &mut |w| {
            if readers[w].last() != Some(&(i as u32)) {
                readers[w].push(i as u32);
            }
        });
    }
    let mut external = vec![false; p.width];
    for (_, w) in &p.outputs {
        external[*w] = true;
    }
    for c in &p.cells {
        external[c.next_wire] = true;
    }
    let mut cands: Vec<Region> = Vec::new();
    let mut candidate_roots = 0usize;
    for i in 0..n {
        let s = pop(i);
        if s == 0 || p.ops[i].kind == Kind::Table || (!cfg.frontier && s > cfg.max_cells.min(8)) {
            continue;
        }
        if has_check(&p.ops[i]) {
            continue; // a region never contains an operation with a run-time check (see `has_check`)
        }
        candidate_roots += 1;
        // ancestors
        let mut anc: Vec<usize> = Vec::new();
        let mut seen: HashMap<usize, ()> = HashMap::new();
        let mut stack = vec![i];
        seen.insert(i, ());
        while let Some(x) = stack.pop() {
            reads(&p.ops[x], &mut |w| {
                if w >= ncells && ord_of[w] != u32::MAX {
                    let j = ord_of[w] as usize;
                    if seen.insert(j, ()).is_none() {
                        anc.push(j);
                        stack.push(j);
                    }
                }
            });
        }
        anc.sort_unstable_by(|a, b| b.cmp(a));
        let mut members: HashMap<usize, ()> = HashMap::new();
        members.insert(i, ());
        for &x in &anc {
            let w = p.ops[x].wire;
            if external[w] || has_check(&p.ops[x]) {
                continue;
            }
            if readers[w].iter().all(|r| members.contains_key(&(*r as usize))) {
                members.insert(x, ());
            }
        }
        if members.len() < cfg.min_ops {
            continue;
        }
        let mut mem: Vec<usize> = members.keys().copied().collect();
        mem.sort_unstable();
        let mut frontier: Vec<usize> = Vec::new();
        for &x in &mem {
            reads(&p.ops[x], &mut |w| {
                if (w < ncells || ord_of[w] == u32::MAX || !members.contains_key(&(ord_of[w] as usize))) && !frontier.contains(&w) {
                    frontier.push(w);
                }
            });
        }
        let is_const = |w: usize| w >= ncells && ord_of[w] != u32::MAX && {
            let o = &p.ops[ord_of[w] as usize];
            o.kind == Kind::Affine && o.terms.is_empty()
        };
        let support: Vec<usize> = if cfg.frontier {
            frontier.iter().copied().filter(|&w| !is_const(w)).collect()
        } else {
            (0..ncells).filter(|w| sup[i * words + w / 64] >> (w % 64) & 1 == 1).collect()
        };
        if cfg.frontier && (support.is_empty() || support.len() > cfg.max_cells.min(8)) {
            continue;
        }
        cands.push(Region { root: i, members: mem, support, frontier });
    }
    // greedy: biggest first, no overlap
    cands.sort_by(|a, b| b.members.len().cmp(&a.members.len()).then(a.root.cmp(&b.root)));
    let mut claimed = vec![false; n];
    let mut out = Vec::new();
    for r in cands {
        if r.members.iter().any(|&m| claimed[m]) {
            continue;
        }
        for &m in &r.members {
            claimed[m] = true;
        }
        out.push(r);
    }
    out.sort_by_key(|r| r.root);
    (out, candidate_roots)
}

/// Run `train` through the plain program and learn, for each region, how often each key pattern occurred and the root value it gave.
fn learn(p: &Program, regions: &[Region], train: &[Value], cfg: &TableCfg) -> Result<Vec<Vec<(Vec<u32>, f32)>>, String> {
    let mut counts: Vec<HashMap<Vec<u32>, (u64, f32)>> = vec![HashMap::new(); regions.len()];
    let mut r = ProgramRunner::new(p);
    for t in train {
        r.advance(t)?;
        let v = r.values();
        for (g, reg) in regions.iter().enumerate() {
            let key: Vec<u32> = reg.support.iter().map(|&c| v[c].to_bits()).collect();
            let root = v[p.ops[reg.root].wire];
            let e = counts[g].entry(key).or_insert((0, root));
            e.0 += 1;
        }
    }
    Ok(counts
        .into_iter()
        .map(|m| {
            let mut e: Vec<(Vec<u32>, u64, f32)> = m.into_iter().map(|(k, (c, v))| (k, c, v)).collect();
            e.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            e.truncate(cfg.capacity);
            e.into_iter().map(|(k, _, v)| (k, v)).collect()
        })
        .collect())
}

/// Build the table program from `p` (normally the output of `cse`) and a training stream.
pub fn build(p: &Program, cfg: &TableCfg, train: &[Value]) -> Result<(Program, TableStats), String> {
    let (regions, candidate_roots) = plan(p, cfg);
    let tables = learn(p, &regions, train, cfg)?;
    let mut st = TableStats { regions: regions.len(), ops_before: p.ops.len(), train_ticks: train.len(), candidate_roots, max_cells: cfg.max_cells, ..Default::default() };
    let mut drop = vec![false; p.ops.len()];
    let mut replace: HashMap<usize, usize> = HashMap::new();
    let mut units: Vec<TableUnit> = Vec::new();
    for (g, reg) in regions.iter().enumerate() {
        for &m in &reg.members {
            drop[m] = true;
        }
        st.ops_replaced += reg.members.len();
        st.largest_region = st.largest_region.max(reg.members.len());
        st.entries += tables[g].len();
        let members: Vec<Op> = reg.members.iter().map(|&m| p.ops[m].clone()).collect();
        replace.insert(reg.root, units.len());
        units.push(TableUnit::new(reg.support.clone(), members, p.ops[reg.root].wire, &tables[g]));
    }
    let mut ops: Vec<Op> = Vec::with_capacity(p.ops.len());
    for (i, o) in p.ops.iter().enumerate() {
        if let Some(&u) = replace.get(&i) {
            let reg = regions.iter().find(|r| r.root == i).expect("region");
            ops.push(Op {
                kind: Kind::Table,
                terms: Vec::new(),
                bias: 0.0,
                gate: Vec::new(),
                gate_bias: 0.0,
                candidates: reg.frontier.clone(),
                wire: o.wire,
                depth: o.depth,
                finite: false,
                bit_condition: None,
                short_compare: None,
                approximate_compare: false,
                table: u as u32,
            });
        } else if !drop[i] {
            ops.push(o.clone());
        }
    }
    let mut q = p.clone();
    q.layers = build_layers(&ops);
    st.ops_after = ops.len();
    q.ops = ops;
    q.tables = units;
    q.optimized = true;
    Ok((q, st))
}

/// Hits and misses over all tables of a program.
pub fn counters(p: &Program) -> (u64, u64) {
    p.tables.iter().fold((0, 0), |a, u| (a.0 + u.hits.get(), a.1 + u.misses.get()))
}
