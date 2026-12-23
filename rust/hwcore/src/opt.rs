//! Opt-in passes on a compiled `Program` (the default compile output is not changed by them).
//! `cse`: merge identical operations (same kind, terms, bias, gate, gate bias, candidates after aliasing, same run-time checks).
use crate::compile::{build_layers, Kind, Op, Program};
use std::collections::HashMap;

#[derive(Debug, Clone, Default)]
pub struct CseStats {
    pub ops_before: usize,
    pub ops_after: usize,
    pub weights_before: usize,
    pub weights_after: usize,
    pub layers_before: usize,
    pub layers_after: usize,
    /// identical ops that were NOT merged because their run-time checks (finite / bit condition) differ
    pub blocked_by_checks: usize,
}

fn weights(p: &Program) -> usize {
    p.layers.iter().map(|l| l.weights.len()).sum()
}

/// Merge identical operations, to a fixpoint (ops are visited in wire order, so every input is already canonical).
/// Run-time checks are part of the identity: two ops merge only if both have the same `finite` flag and the same
/// bit condition (after aliasing), so every error of the original program still happens, with the same message.
/// The result keeps the wire numbers (`width` unchanged); a merged-away wire is simply never computed.
pub fn cse(p: &Program) -> (Program, CseStats) {
    let ncells = p.cells.len();
    let mut alias: Vec<usize> = (0..p.width).collect();
    let mut canon: HashMap<Vec<u32>, usize> = HashMap::with_capacity(p.ops.len());
    let mut loose: HashMap<Vec<u32>, ()> = HashMap::new();
    let mut ops: Vec<Op> = Vec::with_capacity(p.ops.len());
    let mut st = CseStats { ops_before: p.ops.len(), weights_before: weights(p), layers_before: p.layers.len(), ..Default::default() };
    for op in &p.ops {
        let terms: Vec<(usize, f32)> = op.terms.iter().map(|&(w, k)| (alias[w], k)).collect();
        let gate: Vec<(usize, f32)> = op.gate.iter().map(|&(w, k)| (alias[w], k)).collect();
        let cands: Vec<usize> = op.candidates.iter().map(|&w| alias[w]).collect();
        let bit = op.bit_condition.map(|w| alias[w]);
        let mut key: Vec<u32> = Vec::with_capacity(8 + 2 * (terms.len() + gate.len()) + cands.len());
        key.push(match op.kind {
            Kind::Affine => 0,
            Kind::Reglu => 1,
            Kind::Boolean => 2,
            Kind::Index => 3,
            Kind::Table => 4,
        });
        key.push(op.bias.to_bits());
        key.push(op.gate_bias.to_bits());
        key.push(terms.len() as u32);
        key.push(gate.len() as u32);
        for &(w, k) in terms.iter().chain(gate.iter()) {
            key.push(w as u32);
            key.push(k.to_bits());
        }
        key.extend(cands.iter().map(|&w| w as u32));
        let loose_key = key.clone();
        key.push(op.finite as u32);
        key.push(bit.map(|w| w as u32 + 1).unwrap_or(0));
        if let Some(&w) = canon.get(&key) {
            alias[op.wire] = w;
            continue;
        }
        if loose.insert(loose_key, ()).is_some() {
            st.blocked_by_checks += 1;
        }
        canon.insert(key, op.wire);
        let mut o = op.clone();
        o.terms = terms;
        o.gate = gate;
        o.candidates = cands;
        o.bit_condition = bit;
        ops.push(o);
    }
    let layers = build_layers(&ops);
    let mut q = p.clone();
    q.cells.iter_mut().for_each(|c| c.next_wire = alias[c.next_wire]);
    q.outputs.iter_mut().for_each(|o| o.1 = alias[o.1]);
    q.ops = ops;
    q.layers = layers;
    q.optimized = true;
    st.ops_after = q.ops.len();
    st.weights_after = weights(&q);
    st.layers_after = q.layers.len();
    let _ = ncells;
    (q, st)
}
