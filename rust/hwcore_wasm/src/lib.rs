//! WebAssembly wrapper of the hwcore library. Hand written C-ABI over linear memory, no wasm-bindgen.
//!
//! No `unsafe` at all: JavaScript never hands us a raw address. Instead we own four buffers (text in, numbers in, text out,
//! 32-bit words out), give JS their addresses (`Vec::as_ptr` is safe to call, we never dereference it), and JS reads and
//! writes them through `memory.buffer` between calls. Programs and runners are kept in tables and addressed by small ids.
//!
//! Call protocol (see web/hwcore_wasm.js):
//!   text_in(len) -> ptr        JS writes UTF-8 bytes (circuit JSON or one tick as JSON) there
//!   num_in(count) -> ptr       JS writes `count` f64 there (one tick as a list, one value per input cell)
//!   compile(len) -> id         0 = error (JSON {"message","blockId"?} in text_out)
//!   describe(id, what)         text_out = layout (0), statistics (1) or network (2) JSON; returns its length, -1 = bad id
//!   runner_new(program) -> id  0 = bad id
//!   advance_json(rid, len) / advance_f64(rid, count)   0 = ok, 1 = error (message in text_out as plain UTF-8), 2 = bad id
//!   collect(rid) -> count      bits_out = f32 bit patterns of cells, nextCells, outputs
//!
//! `.hwc` path (stage 1, no compiler involved): text_in holds the file bytes.
//!   hwc_load(len) -> handle > 0, or a negative code (-1 = rejected file, message in text_out)
//!   hwc_count(h, what) -> 0 inputs, 1 cells, 2 outputs, 3 values; -2 = bad handle
//!   hwc_names(h, what) -> JSON list of names in text_out (0 inputs, 1 cells, 2 outputs), returns its length; -2 = bad handle
//!   hwc_set_input(h, i, f32_bits)   put a value into input i for the next step (inputs not set keep their stored value)
//!   hwc_step(h) -> 0 ok, 1 run error (message in text_out), -2 bad handle; pending inputs are cleared afterwards
//!   hwc_collect(h) -> count         bits_out = cells, nextCells, outputs of the last tick; -2 = bad handle
//!   hwc_reset(h), hwc_free(h)
//!
//! Since Rust 1.82 the `unsafe_code` lint also fires on `#[no_mangle]` (an exported symbol could clash with another one).
//! That attribute is the only thing in this crate that needs it: there is not one `unsafe` block. So the crate is
//! `deny(unsafe_code)` and the module `abi`, which holds just the thin exported functions, allows it. The `hwcore`
//! library keeps `#![forbid(unsafe_code)]`.
#![deny(unsafe_code)]

use hwcore::{Circuit, Runner, build_tables, compile, cse, TableCfg, network_json, parse_json, statistics_json, Program, ProgramRunner};
use serde_json::Value;
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Default)]
struct State {
    text_in: Vec<u8>,
    num_in: Vec<u64>,
    text_out: Vec<u8>,
    bits_out: Vec<u32>,
    programs: Vec<Option<Rc<Program>>>,
    runners: Vec<Option<ProgramRunner<Rc<Program>>>>,
    /// stage 1 path: `.hwc` files loaded as they are (no compile), with their runner and the pending input of the next tick
    hwcs: Vec<Option<HwcRun>>,
}

struct HwcRun {
    circuit: Rc<Circuit>,
    runner: Runner<Rc<Circuit>>,
    input: Vec<Option<f32>>,
}

thread_local! {
    static S: RefCell<State> = RefCell::new(State::default());
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    S.with(|s| f(&mut s.borrow_mut()))
}

fn put_slot<T>(table: &mut Vec<Option<T>>, v: T) -> i32 {
    for (i, slot) in table.iter_mut().enumerate() {
        if slot.is_none() {
            *slot = Some(v);
            return (i + 1) as i32;
        }
    }
    table.push(Some(v));
    table.len() as i32
}

fn slot_mut<T>(table: &mut [Option<T>], id: i32) -> Option<&mut T> {
    if id < 1 {
        return None;
    }
    table.get_mut((id - 1) as usize).and_then(|s| s.as_mut())
}

/// Drop a JSON value without recursion (a deeply nested file would overflow the wasm stack in the default drop).
fn drop_flat(v: Value) {
    let mut work = vec![v];
    while let Some(x) = work.pop() {
        match x {
            Value::Array(a) => work.extend(a),
            Value::Object(m) => work.extend(m.into_iter().map(|(_, v)| v)),
            _ => {}
        }
    }
}

fn parse_in(bytes: &[u8]) -> Result<Value, String> {
    let text = String::from_utf8_lossy(bytes);
    parse_json(text.as_bytes()).map_err(|e| format!("bad json: {e}"))
}

/// Exported functions. Thin: all logic is in the safe code above.
#[allow(unsafe_code)]
mod abi {
    use super::*;

    #[no_mangle]
    pub extern "C" fn hw_text_in(len: usize) -> usize {
        with(|s| {
            s.text_in.resize(len, 0);
            s.text_in.as_ptr() as usize
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_num_in(count: usize) -> usize {
        with(|s| {
            s.num_in.resize(count, 0);
            s.num_in.as_ptr() as usize
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_text_out_ptr() -> usize {
        with(|s| s.text_out.as_ptr() as usize)
    }

    #[no_mangle]
    pub extern "C" fn hw_text_out_len() -> usize {
        with(|s| s.text_out.len())
    }

    #[no_mangle]
    pub extern "C" fn hw_bits_out_ptr() -> usize {
        with(|s| s.bits_out.as_ptr() as usize)
    }

    #[no_mangle]
    pub extern "C" fn hw_bits_out_len() -> usize {
        with(|s| s.bits_out.len())
    }

    /// Compile the circuit JSON in text_in[..len]. Returns the program id, or 0 (error JSON in text_out).
    #[no_mangle]
    pub extern "C" fn hw_compile(len: usize) -> i32 {
        with(|s| {
            let len = len.min(s.text_in.len());
            let doc = match parse_in(&s.text_in[..len]) {
                Ok(d) => d,
                Err(m) => {
                    s.text_out = serde_json::json!({ "message": m }).to_string().into_bytes();
                    return 0;
                }
            };
            let res = compile(&doc, &[]);
            drop_flat(doc);
            match res {
                Ok(p) => put_slot(&mut s.programs, Rc::new(p)),
                Err(e) => {
                    let mut o = serde_json::Map::new();
                    o.insert("message".into(), Value::String(e.message));
                    if let Some(b) = e.block_id {
                        o.insert("blockId".into(), b);
                    }
                    s.text_out = Value::Object(o).to_string().into_bytes();
                    0
                }
            }
        })
    }

    /// what: 0 layout {cells:[{name,policy}], inputs:[name], outputs:[name]}, 1 statistics, 2 network (as run_node.js `network()`).
    #[no_mangle]
    pub extern "C" fn hw_describe(id: i32, what: i32) -> i32 {
        with(|s| {
            let p = match slot_mut(&mut s.programs, id) {
                Some(p) => p.clone(),
                None => return -1,
            };
            let v = match what {
                0 => serde_json::json!({
                    "cells": p.cells.iter().map(|c| serde_json::json!({"name": c.name, "policy": c.policy})).collect::<Vec<_>>(),
                    "inputs": p.cells.iter().filter(|c| c.policy == 1).map(|c| c.name.clone()).collect::<Vec<_>>(),
                    "outputs": p.outputs.iter().map(|o| o.0.clone()).collect::<Vec<_>>(),
                }),
                1 => statistics_json(&p),
                2 => network_json(&p),
                _ => return -1,
            };
            s.text_out = v.to_string().into_bytes();
            s.text_out.len() as i32
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_program_free(id: i32) {
        with(|s| {
            if id >= 1 {
                if let Some(slot) = s.programs.get_mut((id - 1) as usize) {
                    *slot = None;
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_runner_new(program: i32) -> i32 {
        with(|s| {
            let p = match slot_mut(&mut s.programs, program) {
                Some(p) => p.clone(),
                None => return 0,
            };
            put_slot(&mut s.runners, ProgramRunner::new(p))
        })
    }

    /// Opt-in passes on a program (reuse passes): flags bit0 = cse, bit2 = table (trained on the tick list in text_in[..len], a JSON array).
    /// Returns the id of the new (run-only) program, 0 = bad id or error (message in text_out).
    #[no_mangle]
    pub extern "C" fn hw_optimize(program: i32, flags: i32, len: usize) -> i32 {
        with(|s| {
            let p = match slot_mut(&mut s.programs, program) {
                Some(p) => p.clone(),
                None => return 0,
            };
            let mut q = if flags & 1 != 0 { cse(&p).0 } else { (*p).clone() };
            if flags & 4 != 0 {
                let len = len.min(s.text_in.len());
                let train = match parse_in(&s.text_in[..len]) {
                    Ok(Value::Array(a)) => a,
                    Ok(_) => {
                        s.text_out = b"training stream must be a list of ticks".to_vec();
                        return 0;
                    }
                    Err(m) => {
                        s.text_out = m.into_bytes();
                        return 0;
                    }
                };
                match build_tables(&q, &TableCfg::default(), &train) {
                    Ok((r, _)) => q = r,
                    Err(m) => {
                        s.text_out = m.into_bytes();
                        return 0;
                    }
                }
            }
            put_slot(&mut s.programs, Rc::new(q))
        })
    }

    /// Opt-in passes of a runner: flags bit1 = incr. 0 = ok, 2 = bad id.
    #[no_mangle]
    pub extern "C" fn hw_runner_opt(rid: i32, flags: i32) -> i32 {
        with(|s| match slot_mut(&mut s.runners, rid) {
            Some(r) => {
                if flags & 2 != 0 {
                    r.enable_incr();
                }
                0
            }
            None => 2,
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_runner_free(rid: i32) {
        with(|s| {
            if rid >= 1 {
                if let Some(slot) = s.runners.get_mut((rid - 1) as usize) {
                    *slot = None;
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_runner_reset(rid: i32) -> i32 {
        with(|s| match slot_mut(&mut s.runners, rid) {
            Some(r) => {
                r.reset();
                0
            }
            None => 2,
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_advance_json(rid: i32, len: usize) -> i32 {
        with(|s| {
            let len = len.min(s.text_in.len());
            let State { text_in, runners, text_out, .. } = s;
            let r = match slot_mut(runners, rid) {
                Some(r) => r,
                None => return 2,
            };
            let res = match parse_in(&text_in[..len]) {
                Ok(v) => {
                    let res = r.advance(&v);
                    drop_flat(v);
                    res
                }
                Err(m) => Err(m),
            };
            match res {
                Ok(_) => 0,
                Err(m) => {
                    *text_out = m.into_bytes();
                    1
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_advance_f64(rid: i32, count: usize) -> i32 {
        with(|s| {
            let State { num_in, runners, text_out, .. } = s;
            let r = match slot_mut(runners, rid) {
                Some(r) => r,
                None => return 2,
            };
            let count = count.min(num_in.len());
            // the list is converted on the stack for small circuits, on the heap otherwise
            let list: Vec<f64> = num_in[..count].iter().map(|&b| f64::from_bits(b)).collect();
            match r.advance_f64(&list) {
                Ok(_) => 0,
                Err(m) => {
                    *text_out = m.into_bytes();
                    1
                }
            }
        })
    }

    /// Copy cells, nextCells and outputs of the last tick into bits_out (f32 bit patterns). Returns the word count.
    #[no_mangle]
    pub extern "C" fn hw_collect(rid: i32) -> i32 {
        with(|s| {
            let State { runners, bits_out, .. } = s;
            let r = match slot_mut(runners, rid) {
                Some(r) => r,
                None => return -1,
            };
            bits_out.clear();
            bits_out.extend(r.cells().iter().map(|x| x.to_bits()));
            bits_out.extend(r.next_cells().iter().map(|x| x.to_bits()));
            let n_out = r.output_count();
            for i in 0..n_out {
                bits_out.push(r.output(i).to_bits());
            }
            bits_out.len() as i32
        })
    }

    // ---- .hwc path ---------------------------------------------------------------------------------------------

    /// Load the `.hwc` bytes in text_in[..len]. Returns the handle (> 0) or -1 (message in text_out). Never traps on bad input.
    #[no_mangle]
    pub extern "C" fn hw_hwc_load(len: usize) -> i32 {
        with(|s| {
            let len = len.min(s.text_in.len());
            match Circuit::from_bytes(&s.text_in[..len]) {
                Ok(c) => {
                    let c = Rc::new(c);
                    let runner = Runner::new(c.clone());
                    let input = vec![None; runner.input_count()];
                    put_slot(&mut s.hwcs, HwcRun { circuit: c, runner, input })
                }
                Err(e) => {
                    s.text_out = e.to_string().into_bytes();
                    -1
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_hwc_free(h: i32) {
        with(|s| {
            if h >= 1 {
                if let Some(slot) = s.hwcs.get_mut((h - 1) as usize) {
                    *slot = None;
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_hwc_count(h: i32, what: i32) -> i32 {
        with(|s| match slot_mut(&mut s.hwcs, h) {
            Some(r) => match what {
                0 => r.input.len() as i32,
                1 => r.circuit.cells.len() as i32,
                2 => r.circuit.outputs.len() as i32,
                3 => r.circuit.value_count as i32,
                _ => -1,
            },
            None => -2,
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_hwc_names(h: i32, what: i32) -> i32 {
        with(|s| {
            let State { hwcs, text_out, .. } = s;
            let r = match slot_mut(hwcs, h) {
                Some(r) => r,
                None => return -2,
            };
            let c = &r.circuit;
            let names: Vec<&str> = match what {
                0 => c.input_cells().iter().map(|&i| c.cells[i].name.as_str()).collect(),
                1 => c.cells.iter().map(|x| x.name.as_str()).collect(),
                2 => c.outputs.iter().map(|x| x.name.as_str()).collect(),
                _ => return -1,
            };
            *text_out = serde_json::to_string(&names).unwrap_or_default().into_bytes();
            text_out.len() as i32
        })
    }

    /// 0 ok, -1 index out of range, -2 bad handle.
    #[no_mangle]
    pub extern "C" fn hw_hwc_set_input(h: i32, i: usize, bits: u32) -> i32 {
        with(|s| match slot_mut(&mut s.hwcs, h) {
            Some(r) => match r.input.get_mut(i) {
                Some(slot) => {
                    *slot = Some(f32::from_bits(bits));
                    0
                }
                None => -1,
            },
            None => -2,
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_hwc_step(h: i32) -> i32 {
        with(|s| {
            let State { hwcs, text_out, .. } = s;
            let r = match slot_mut(hwcs, h) {
                Some(r) => r,
                None => return -2,
            };
            let res = r.runner.advance(&r.input);
            for x in r.input.iter_mut() {
                *x = None;
            }
            match res {
                Ok(_) => 0,
                Err(e) => {
                    *text_out = e.to_string().into_bytes();
                    1
                }
            }
        })
    }

    #[no_mangle]
    pub extern "C" fn hw_hwc_reset(h: i32) -> i32 {
        with(|s| match slot_mut(&mut s.hwcs, h) {
            Some(r) => {
                r.runner.reset();
                for x in r.input.iter_mut() {
                    *x = None;
                }
                0
            }
            None => -2,
        })
    }

    /// cells, nextCells, outputs of the last tick as f32 bit patterns into bits_out. Returns the word count.
    #[no_mangle]
    pub extern "C" fn hw_hwc_collect(h: i32) -> i32 {
        with(|s| {
            let State { hwcs, bits_out, .. } = s;
            let r = match slot_mut(hwcs, h) {
                Some(r) => r,
                None => return -2,
            };
            bits_out.clear();
            bits_out.extend(r.runner.cells().iter().map(|x| x.to_bits()));
            bits_out.extend(r.runner.next_cells().iter().map(|x| x.to_bits()));
            for i in 0..r.runner.output_count() {
                bits_out.push(r.runner.output(i).to_bits());
            }
            bits_out.len() as i32
        })
    }
}
