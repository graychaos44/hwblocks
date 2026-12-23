//! `.hwc` writer: a compiled `Program` as the file that `scopelib/handwired_core.py` (`회로내보내기`) writes,
//! byte for byte. Layout: section 10 of that file. Only operations that the roots (next values + outputs) reach are
//! written, grouped into layers by depth; sections 4 (cells) and 5 (outputs) are written when there are any.
use crate::compile::{Kind, Program};
use std::collections::{BTreeMap, HashMap};

const MAGIC: &[u8; 8] = b"HWCIRC\0\0";
const VERSION: u32 = 1;
const HEADER_BYTES: usize = 64;

fn put_u32(b: &mut Vec<u8>, x: u32) {
    b.extend_from_slice(&x.to_le_bytes());
}
fn put_i32(b: &mut Vec<u8>, x: i32) {
    b.extend_from_slice(&x.to_le_bytes());
}
fn put_f32(b: &mut Vec<u8>, x: f32) {
    b.extend_from_slice(&x.to_bits().to_le_bytes());
}

pub fn export_hwc(p: &Program) -> Vec<u8> {
    assert!(!p.optimized, "an optimized program cannot be exported");
    let ncells = p.cells.len();
    let roots: Vec<usize> = p.cells.iter().map(|c| c.next_wire).chain(p.outputs.iter().map(|o| o.1)).collect();
    // live operations (findLiveOperations): terms and gate of every op, plus the candidates of index ops
    let mut live = vec![false; p.ops.len()];
    let mut todo: Vec<usize> = roots.clone();
    while let Some(w) = todo.pop() {
        if w < ncells {
            continue;
        }
        let i = w - ncells;
        if live[i] {
            continue;
        }
        live[i] = true;
        let op = &p.ops[i];
        todo.extend(op.terms.iter().map(|t| t.0));
        todo.extend(op.gate.iter().map(|t| t.0));
        todo.extend(op.candidates.iter().copied());
    }
    let live_count = live.iter().filter(|x| **x).count();
    let value_count = ncells + live_count;
    let mut by_depth: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (i, op) in p.ops.iter().enumerate() {
        if live[i] {
            by_depth.entry(op.depth).or_default().push(i);
        }
    }
    let mut order: Vec<i32> = vec![0; value_count];
    let mut pos: Vec<i64> = vec![-1; p.width];
    for w in 0..ncells {
        order[w] = w as i32;
        pos[w] = w as i64;
    }
    let mut avail = ncells;
    let mut layers = Vec::new();
    put_u32(&mut layers, by_depth.len() as u32);
    for ops in by_depth.values() {
        let n = ops.len();
        let mut inputs: Vec<usize> = Vec::new();
        {
            let mut seen: HashMap<usize, ()> = HashMap::new();
            for &oi in ops {
                let op = &p.ops[oi];
                for &(w, _) in op.terms.iter().chain(op.gate.iter()) {
                    if seen.insert(w, ()).is_none() {
                        inputs.push(w);
                    }
                }
            }
        }
        inputs.sort_by_key(|&w| pos[w]);
        let col: HashMap<usize, u32> = inputs.iter().enumerate().map(|(k, &w)| (w, k as u32)).collect();
        let gate_n = ops.iter().filter(|&&oi| p.ops[oi].kind == Kind::Reglu).count();
        let read_n = ops.iter().filter(|&&oi| p.ops[oi].kind == Kind::Index).count();
        let rows = n + gate_n + read_n;
        let mut bias = vec![0f32; rows];
        let mut row_terms: Vec<&[(usize, f32)]> = vec![&[]; rows];
        let mut kinds = vec![0u8; n];
        let (mut gate_k, mut read_k, mut bit_n) = (0usize, 0usize, 0usize);
        let mut reads: Vec<(Vec<i32>,)> = Vec::new();
        for (row, &oi) in ops.iter().enumerate() {
            let op = &p.ops[oi];
            order[avail + row] = op.wire as i32;
            pos[op.wire] = (avail + row) as i64;
            bias[row] = op.bias;
            row_terms[row] = &op.terms;
            match op.kind {
                Kind::Reglu => {
                    let g = n + gate_k;
                    bias[g] = op.gate_bias;
                    row_terms[g] = &op.gate;
                    kinds[row] = 1;
                    gate_k += 1;
                }
                Kind::Boolean => {
                    kinds[row] = 2;
                    bit_n += 1;
                }
                Kind::Index => {
                    let r = n + gate_n + read_k;
                    bias[r] = op.gate_bias;
                    row_terms[r] = &op.gate;
                    kinds[row] = 3;
                    reads.push((op.candidates.iter().map(|&w| pos[w] as i32).collect(),));
                    read_k += 1;
                }
                Kind::Affine | Kind::Table => {}
            }
        }
        let mut offsets: Vec<u32> = vec![0];
        let mut columns: Vec<u32> = Vec::new();
        let mut weights: Vec<f32> = Vec::new();
        for t in &row_terms {
            for &(w, c) in t.iter() {
                columns.push(col[&w]);
                weights.push(c);
            }
            offsets.push(columns.len() as u32);
        }
        for x in [inputs.len(), n, rows, columns.len(), gate_n, bit_n, read_n, 0] {
            put_u32(&mut layers, x as u32);
        }
        for &w in &inputs {
            put_i32(&mut layers, pos[w] as i32);
        }
        for &b in &bias {
            put_f32(&mut layers, b);
        }
        for &o in &offsets {
            put_u32(&mut layers, o);
        }
        for &c in &columns {
            put_u32(&mut layers, c);
        }
        for &w in &weights {
            put_f32(&mut layers, w);
        }
        layers.extend_from_slice(&kinds);
        layers.extend(std::iter::repeat(0u8).take((4 - n % 4) % 4));
        for (cands,) in &reads {
            put_u32(&mut layers, 0); // flags: clamp on both sides
            put_u32(&mut layers, cands.len() as u32);
            for &c in cands {
                put_i32(&mut layers, c);
            }
        }
        avail += n;
    }
    let mut names: Vec<u8> = Vec::new();
    let mut name_at = |s: &str| -> (u32, u32) {
        let start = names.len() as u32;
        names.extend_from_slice(s.as_bytes());
        (start, s.len() as u32)
    };
    let mut sections: BTreeMap<u32, Vec<u8>> = BTreeMap::new();
    let mut s1 = Vec::new();
    for &w in &order {
        put_i32(&mut s1, w);
    }
    sections.insert(1, s1);
    let mut s2 = Vec::new();
    for &w in &roots {
        put_i32(&mut s2, w as i32);
    }
    sections.insert(2, s2);
    sections.insert(3, layers);
    if ncells > 0 {
        let mut s4 = Vec::new();
        for c in &p.cells {
            let (start, len) = name_at(&c.name);
            s4.push(if c.policy == 1 { 1u8 } else { 3u8 });
            s4.push(0); // exact-bit flag: circuits built from JSON never declare it
            s4.extend_from_slice(&[0, 0]);
            put_f32(&mut s4, c.initial as f32);
            put_f32(&mut s4, c.min as f32);
            put_f32(&mut s4, c.max as f32);
            put_i32(&mut s4, c.next_wire as i32);
            put_u32(&mut s4, start);
            put_u32(&mut s4, len);
            put_u32(&mut s4, 0);
        }
        sections.insert(4, s4);
    }
    if !p.outputs.is_empty() {
        let mut s5 = Vec::new();
        for (name, w) in &p.outputs {
            let (start, len) = name_at(name);
            put_i32(&mut s5, *w as i32);
            put_u32(&mut s5, start);
            put_u32(&mut s5, len);
        }
        sections.insert(5, s5);
    }
    sections.insert(6, names);
    let mut list = Vec::new();
    let mut body = Vec::new();
    let base = HEADER_BYTES + 12 * sections.len();
    for (n, data) in &sections {
        put_u32(&mut list, *n);
        put_u32(&mut list, (base + body.len()) as u32);
        put_u32(&mut list, data.len() as u32);
        body.extend_from_slice(data);
        body.extend(std::iter::repeat(0u8).take((4 - data.len() % 4) % 4));
    }
    let mut out = Vec::with_capacity(base + body.len());
    out.extend_from_slice(MAGIC);
    for x in [
        VERSION,
        HEADER_BYTES as u32,
        ncells as u32,
        value_count as u32,
        p.width as u32,
        by_depth.len() as u32,
        if ncells > 0 { ncells as u32 } else { 0 },
        roots.len() as u32,
        p.outputs.len() as u32,
        sections.len() as u32,
    ] {
        put_u32(&mut out, x);
    }
    out.resize(HEADER_BYTES, 0);
    out.extend_from_slice(&list);
    out.extend_from_slice(&body);
    out
}
