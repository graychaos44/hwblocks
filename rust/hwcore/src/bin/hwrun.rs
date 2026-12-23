//! hwrun <circuit.hwc> <example.json>          run and print per-tick bits as JSON
//! hwrun --hwt <파일.hwt> [--export out.hwc] [--ticks N] [--knob 이름=값]
//! hwrun --multi <목록.json> [--arbiter order|priority|score]  같은 틱에 여러 회로 실행
//! hwrun --bench N <circuit.hwc> <example.json> time N ticks of advance only
//! hwrun --circuit <circuit.json> [--noinputs] [--export out.hwc]  stage 2: compile the circuit JSON, run its `inputs`, print
//!                                              {version, statistics, network, ticks[{tick, bits}]}
//! hwrun --compile-bench N <circuit.json>       time N compiles (first call and mean), parse excluded
//! hwrun --stream <circuit.json> [--opt cse,incr]  compile once, then one input tick per stdin line -> one output line per tick
//!                                              (memory cells are kept between lines; see docs/MANUAL.md, streaming)
use hwcore::{compile, export_hwc, hex, network_json, statistics_json, Circuit, HwError, ProgramRunner, Runner};
use serde_json::Value;
use std::fmt::Write as _;
use std::process::exit;
use std::time::Instant;

#[path = "hwrun/multi.rs"]
mod multi;

fn fail(m: impl std::fmt::Display) -> ! {
    eprintln!("{m}");
    exit(1);
}

fn to_f32(v: &Value) -> Result<f32, HwError> {
    let x = match v {
        Value::Number(n) => hwcore::nf64(n),
        _ => return Err(HwError::Run("input must be a number".into())),
    };
    let f = x as f32;
    if !x.is_finite() || !f.is_finite() {
        return Err(HwError::Run("input must be a finite f32 number".into()));
    }
    Ok(f)
}

/// Convert every tick of the example into per-input-cell values (done before timing).
fn load_ticks(names: &[&str], doc: &Value) -> Result<Vec<Vec<Option<f32>>>, HwError> {
    let ticks = doc
        .get("inputs")
        .and_then(|v| v.as_array())
        .ok_or_else(|| HwError::Run("example needs an `inputs` tick list".into()))?;
    let mut out = Vec::with_capacity(ticks.len());
    for t in ticks {
        let mut row: Vec<Option<f32>> = vec![None; names.len()];
        match t {
            Value::Array(a) => {
                if a.len() != names.len() {
                    return Err(HwError::Run("input list length differs".into()));
                }
                for (i, v) in a.iter().enumerate() {
                    row[i] = Some(to_f32(v)?);
                }
            }
            Value::Object(m) => {
                for (k, v) in m {
                    let mut hit = false;
                    for (i, n) in names.iter().enumerate() {
                        if n == k {
                            row[i] = Some(to_f32(v)?);
                            hit = true;
                        }
                    }
                    if !hit {
                        return Err(HwError::Run(format!("unknown input name: {k}")));
                    }
                }
            }
            _ => return Err(HwError::Run("each tick must be an object or an array".into())),
        }
        out.push(row);
    }
    Ok(out)
}

fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into())
}

fn emit_map(o: &mut String, key: &str, names: impl Iterator<Item = (String, f32)>) {
    let _ = write!(o, "\"{key}\":{{");
    for (i, (n, v)) in names.enumerate() {
        if i > 0 {
            o.push(',');
        }
        let _ = write!(o, "{}:\"{}\"", js(&n), hex(v));
    }
    o.push('}');
}

fn run(c: &Circuit, ticks: &[Vec<Option<f32>>]) -> Result<String, HwError> {
    let mut r = Runner::new(c);
    let mut o = String::from("{\"version\":1,\"ticks\":[");
    for (t, row) in ticks.iter().enumerate() {
        let n = r.advance(row)?;
        if t > 0 {
            o.push(',');
        }
        let _ = write!(o, "{{\"tick\":{n},\"bits\":{{");
        emit_map(&mut o, "cells", c.cells.iter().zip(r.cells()).map(|(x, v)| (x.name.clone(), *v)));
        o.push(',');
        emit_map(&mut o, "nextCells", c.cells.iter().zip(r.next_cells()).map(|(x, v)| (x.name.clone(), *v)));
        o.push(',');
        emit_map(&mut o, "outputs", c.outputs.iter().enumerate().map(|(i, x)| (x.name.clone(), r.output(i))));
        o.push_str("}}");
    }
    o.push_str("]}\n");
    Ok(o)
}

fn bench(c: &Circuit, ticks: &[Vec<Option<f32>>], n: u64) -> Result<(), HwError> {
    if ticks.is_empty() {
        return Err(HwError::Run("example has no ticks".into()));
    }
    let mut r = Runner::new(c);
    // warm-up: one pass
    for row in ticks {
        r.advance(row)?;
    }
    r.reset();
    let start = Instant::now();
    let mut i = 0usize;
    for _ in 0..n {
        r.advance(&ticks[i])?;
        i += 1;
        if i == ticks.len() {
            i = 0;
            r.reset();
        }
    }
    let dt = start.elapsed().as_secs_f64();
    println!("{{\"ticks\":{n},\"seconds\":{dt:.6},\"ns_per_tick\":{:.1}}}", dt * 1e9 / n as f64);
    Ok(())
}

/// The program that is run: the compiled one, or the one rewritten by the requested passes (cse, then table).
/// `own_inputs` = the circuit's own tick list, used to train the tables when no --train stream is given.
fn runtime_program(p: &hwcore::Program, o: &Opts, own_inputs: &[Value]) -> Result<(hwcore::Program, Option<hwcore::CseStats>, Option<hwcore::TableStats>), String> {
    let mut q = p.clone();
    let mut cs = None;
    let mut ts = None;
    if o.opt.iter().any(|x| x == "cse") {
        let (r, st) = hwcore::cse(&q);
        q = r;
        cs = Some(st);
    }
    if o.opt.iter().any(|x| x == "table") {
        let train: Vec<Value> = match &o.train {
            Some(f) => stream_ticks(f)?,
            None => own_inputs[..o.train_first.unwrap_or(own_inputs.len()).min(own_inputs.len())].to_vec(),
        };
        let (r, st) = hwcore::build_tables(&q, &o.table_cfg, &train)?;
        q = r;
        ts = Some(st);
    }
    Ok((q, cs, ts))
}

fn make_runner<'a>(rt: &'a hwcore::Program, o: &Opts) -> Result<ProgramRunner<&'a hwcore::Program>, String> {
    let mut r = ProgramRunner::new(rt);
    if o.opt.iter().any(|x| x == "incr") {
        r.enable_incr();
    }
    Ok(r)
}

fn table_json(t: &hwcore::TableStats, rt: &hwcore::Program) -> String {
    let (h, m) = hwcore::table_counters(rt);
    format!("{{\"regions\":{},\"ops_replaced\":{},\"ops_before\":{},\"ops_after\":{},\"entries\":{},\"train_ticks\":{},\"candidate_roots\":{},\"largest_region\":{},\"max_cells\":{},\"hits\":{},\"misses\":{}}}", t.regions, t.ops_replaced, t.ops_before, t.ops_after, t.entries, t.train_ticks, t.candidate_roots, t.largest_region, t.max_cells, h, m)
}

fn bits_map(o: &mut String, key: &str, items: impl Iterator<Item = (String, f32)>) {
    emit_map(o, key, items);
}

/// Prints the error the way tools/run_node.js does (message first; blockId on a second line when set).
fn report_compile_error(e: &hwcore::CompileError) -> ! {
    eprintln!("{}", e.message);
    if let Some(b) = &e.block_id {
        eprintln!("blockId: {}", b);
    }
    exit(1);
}

fn parse_deep(path: &str) -> Result<Value, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {path}: {e}"))?;
    // node reads the file as UTF-8 and replaces bad bytes
    let text = String::from_utf8_lossy(&bytes);
    hwcore::parse_json(text.as_bytes()).map_err(|e| format!("bad json: {e}"))
}

/// Options of `--circuit` and `--bench-run` after the file name.
#[derive(Default)]
struct Opts {
    ticks: Option<usize>,
    knobs: std::collections::HashMap<String, f64>,
    noinputs: bool,
    export: Option<String>,
    /// stream file ({"inputs": [...]} or a plain list) used instead of the circuit's own `inputs`
    inputs: Option<String>,
    /// opt-in passes: cse, incr, table, incr, table
    opt: Vec<String>,
    /// stream file for training the pattern tables
    train: Option<String>,
    table_cfg: hwcore::TableCfg,
    /// train the tables on only the first N ticks of the circuit's own inputs (tests the fallback path)
    train_first: Option<usize>,
}

fn parse_opts(args: &[String], usage: &str, hwt: bool) -> Opts {
    let mut o = Opts::default();
    let mut k = 0;
    while k < args.len() {
        let val = |k: &mut usize| -> String {
            *k += 1;
            match args.get(*k) {
                Some(v) => v.clone(),
                None => fail(usage),
            }
        };
        match args[k].as_str() {
            "--ticks" if hwt => {
                let n = val(&mut k).parse().ok().filter(|&n| n > 0).unwrap_or_else(|| fail("--ticks 뒤에 양의 정수가 필요합니다"));
                o.ticks = Some(n);
            }
            "--knob" if hwt => {
                for pair in val(&mut k).split(',') {
                    let (key, v) = pair.split_once('=').unwrap_or_else(|| fail(usage));
                    let n = v.trim().parse::<f64>().unwrap_or_else(|_| fail(usage));
                    o.knobs.insert(key.trim().to_owned(), n);
                }
            }
            "--noinputs" => o.noinputs = true,
            "--export" => o.export = Some(val(&mut k)),
            "--inputs" => o.inputs = Some(val(&mut k)),
            "--train" => o.train = Some(val(&mut k)),
            "--table-k" => o.table_cfg.max_cells = val(&mut k).parse().unwrap_or_else(|_| fail(usage)),
            "--train-first" => o.train_first = Some(val(&mut k).parse().unwrap_or_else(|_| fail(usage))),
            "--table-cells" => o.table_cfg.frontier = false,
            "--table-min" => o.table_cfg.min_ops = val(&mut k).parse().unwrap_or_else(|_| fail(usage)),
            "--table-cap" => o.table_cfg.capacity = val(&mut k).parse().unwrap_or_else(|_| fail(usage)),
            "--opt" => {
                for name in val(&mut k).split(',') {
                    if !["cse", "incr", "table"].contains(&name) {
                        fail(format!("unknown pass {name}; passes: cse, incr, table, incr, table"));
                    }
                    o.opt.push(name.to_string());
                }
            }
            _ => fail(usage),
        }
        k += 1;
    }
    o
}

fn stream_ticks(path: &str) -> Result<Vec<Value>, String> {
    let v = parse_deep(path)?;
    match v {
        Value::Array(a) => Ok(a),
        Value::Object(mut m) => match m.remove("inputs") {
            Some(Value::Array(a)) => Ok(a),
            _ => Err(format!("{path}: no `inputs` list")),
        },
        _ => Err(format!("{path}: not a stream")),
    }
}

fn run_circuit(path: &str, o: &Opts, hwt: bool) -> Result<String, String> {
    let (no_inputs_ok, export) = (o.noinputs, o.export.as_deref());
    let src = if hwt {
        let text = std::fs::read_to_string(path).map_err(|e| format!("파일 읽기 실패 {path} ({e})"))?;
        Some(hwcore::parse_hwt_with_knobs(&text, &o.knobs).map_err(|e| e.to_string())?)
    } else {
        None
    };
    let json;
    let doc = if let Some(h) = &src {
        &h.circuit
    } else {
        json = std::mem::ManuallyDrop::new(parse_deep(path)?);
        &json
    };
    let empty: Vec<Value> = Vec::new();
    let stream: Vec<Value>;
    let ticks: &Vec<Value> = if let Some(f) = &o.inputs {
        stream = stream_ticks(f)?;
        &stream
    } else {
        match doc.get("inputs") {
            Some(Value::Array(a)) => a,
            None if no_inputs_ok => &empty,
            _ => return Err("inputs 틱 목록이 필요합니다.".into()),
        }
    };
    let compiled;
    let program = if let Some(h) = &src {
        &h.program
    } else {
        compiled = compile(doc, &[]).unwrap_or_else(|e| report_compile_error(&e));
        &compiled
    };
    let count = o.ticks.unwrap_or(if hwt && ticks.is_empty() { 1 } else { ticks.len() });
    if !ticks.is_empty() && count > ticks.len() {
        return Err(format!("입력 틱이 {}개뿐입니다. --ticks 값을 줄여 주세요", ticks.len()));
    }
    let ticks = &ticks[..count.min(ticks.len())];
    let default_input = serde_json::json!({});
    let own_ticks = src.as_ref().filter(|_| o.inputs.is_none());
    let (rt, stats, tstats) = runtime_program(program, o, ticks)?;
    let mut r = make_runner(&rt, o)?;
    let mut o = String::with_capacity(1 << 20);
    let _ = write!(
        o,
        "{{\"version\":1,\"statistics\":{},\"network\":{},",
        statistics_json(program),
        network_json(program)
    );
    if stats.is_some() || tstats.is_some() {
        // only with --opt: sizes of the rewritten program (the statistics and network above are those of the compiled one)
        let mut parts: Vec<String> = Vec::new();
        if let Some(s) = &stats {
            parts.push(format!("\"cse\":{{\"ops_before\":{},\"ops_after\":{},\"weights_before\":{},\"weights_after\":{},\"layers_before\":{},\"layers_after\":{},\"blocked_by_checks\":{}}}", s.ops_before, s.ops_after, s.weights_before, s.weights_after, s.layers_before, s.layers_after, s.blocked_by_checks));
        }
        if let Some(t) = &tstats {
            parts.push(format!("\"table\":{}", table_json(t, &rt)));
        }
        let _ = write!(o, "\"opt\":{{{}}},", parts.join(","));
    }
    o.push_str("\"ticks\":[");
    for t in 0..count {
        let n = r.advance(ticks.get(t).unwrap_or(&default_input)).map_err(|msg| {
            if let Some(h) = own_ticks {
                let line = h.tick_lines.get(t).copied().unwrap_or(1);
                HwError::Run(format!("실행 {line}:1 {}번째 틱 {msg}", t + 1)).to_string()
            } else {
                msg
            }
        })?;
        if t > 0 {
            o.push(',');
        }
        push_tick(&mut o, program, &r, n);
    }
    o.push(']');
    if let Some(t) = &tstats {
        let (h, m) = hwcore::table_counters(&rt);
        let _ = write!(o, ",\"opt_run\":{{\"table_hits\":{h},\"table_misses\":{m},\"regions\":{}}}", t.regions);
    }
    o.push_str("}\n");
    if let Some(out) = export {
        // like the Python exporter: written after the run, through a temporary file
        let tmp = format!("{out}.tmp");
        let bytes = match &src {
            Some(h) => h.export_hwc(ticks).map_err(|e| e.to_string())?,
            None => export_hwc(program),
        };
        if hwt {
            if let Some(parent) = std::path::Path::new(out).parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("저장 폴더를 만들 수 없습니다 ({e})"))?;
            }
        }
        std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, out)).map_err(|e| format!("cannot write {out}: {e}"))?;
    }
    Ok(o)
}

/// One tick as `{"tick":n,"bits":{cells,nextCells,outputs}}` (the element of the `ticks` list; also one line of `--stream`).
fn push_tick(o: &mut String, program: &hwcore::Program, r: &ProgramRunner<&hwcore::Program>, n: u64) {
    let _ = write!(o, "{{\"tick\":{n},\"bits\":{{");
    bits_map(o, "cells", program.cells.iter().zip(r.cells()).map(|(x, v)| (x.name.clone(), *v)));
    o.push(',');
    bits_map(o, "nextCells", program.cells.iter().zip(r.next_cells()).map(|(x, v)| (x.name.clone(), *v)));
    o.push(',');
    bits_map(o, "outputs", program.outputs.iter().enumerate().map(|(i, x)| (x.0.clone(), r.output(i))));
    o.push_str("}}");
}

/// Where the user should look when an input is out of range (the sentinel option of the `입력` expression).
fn range_hint(msg: &str) -> Option<String> {
    let name = msg.strip_prefix("칸 범위 밖: ")?;
    Some(format!("입력 '{name}' 이 선언한 범위 밖입니다. 없음 표시(-1, 1e9 등)면 입력({name}, ..., 없음=값, 대신=값) 으로 받으세요: docs/HWT.md 15절, docs/MANUAL.md 센티널"))
}

/// `--stream`: compile once, then every stdin line is one tick (a JSON array or object like the `inputs` of a circuit,
/// or the string "reset"). One output line per input line, flushed at once. A bad line gives `{"error":...}` and the
/// state is kept as before that line (the failed tick is not counted); the run goes on.
fn stream(path: &str, o: &Opts) -> Result<(), String> {
    use std::io::{BufRead, Write};
    let doc: Value = parse_deep(path)?;
    let program = match compile(&doc, &[]) {
        Ok(p) => p,
        Err(e) => report_compile_error(&e),
    };
    let (rt, _, _) = runtime_program(&program, o, &[])?;
    let mut r = make_runner(&rt, o)?;
    let names = |it: Vec<String>| it.iter().map(|n| js(n)).collect::<Vec<_>>().join(",");
    let ins: Vec<String> = program.cells.iter().filter(|c| c.policy == 1).map(|c| c.name.clone()).collect();
    let outs: Vec<String> = program.outputs.iter().map(|x| x.0.clone()).collect();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    let w = |out: &mut std::io::StdoutLock, s: &str| -> Result<(), String> {
        out.write_all(s.as_bytes()).and_then(|_| out.write_all(b"\n")).and_then(|_| out.flush()).map_err(|e| format!("stdout: {e}"))
    };
    w(&mut out, &format!("{{\"ready\":true,\"inputs\":[{}],\"outputs\":[{}]}}", names(ins), names(outs)))?;
    let stdin = std::io::stdin();
    for line in stdin.lock().lines() {
        let line = line.map_err(|e| format!("stdin: {e}"))?;
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        let msg = match hwcore::parse_json(t.as_bytes()) {
            Err(e) => Err(format!("bad json: {e}")),
            Ok(Value::String(s)) if s == "reset" => {
                r.reset();
                w(&mut out, "{\"reset\":true}")?;
                continue;
            }
            Ok(v) => r.advance(&v),
        };
        match msg {
            Ok(n) => {
                let mut s = String::with_capacity(512);
                push_tick(&mut s, &program, &r, n);
                w(&mut out, &s)?;
            }
            Err(m) => {
                let hint = range_hint(&m).map(|h| format!(",\"hint\":{}", js(&h))).unwrap_or_default();
                w(&mut out, &format!("{{\"error\":{}{hint}}}", js(&m)))?;
            }
        }
    }
    Ok(())
}

/// Time `n` ticks of the runner (the stream is cycled; the runner is reset at each wrap). Compile, passes and parsing are not timed.
fn bench_run(path: &str, n: u64, o: &Opts) -> Result<String, String> {
    let doc: Value = parse_deep(path)?;
    let ticks_v: Vec<Value> = match &o.inputs {
        Some(f) => stream_ticks(f)?,
        None => match doc.get("inputs") {
            Some(Value::Array(a)) => a.clone(),
            _ => return Err("inputs 틱 목록이 필요합니다.".into()),
        },
    };
    let program = match compile(&doc, &[]) {
        Ok(p) => p,
        Err(e) => report_compile_error(&e),
    };
    let own: Vec<Value> = ticks_v.clone();
    let t0 = Instant::now();
    let (rt, stats, tstats) = runtime_program(&program, o, &own)?;
    let opt_ms = t0.elapsed().as_secs_f64() * 1e3;
    let mut r = make_runner(&rt, o)?;
    // streams of plain lists only (the benches use list inputs)
    let mut rows: Vec<Vec<f32>> = Vec::with_capacity(ticks_v.len());
    for t in &ticks_v {
        match t {
            Value::Array(a) => rows.push(a.iter().map(|v| match v { Value::Number(x) => hwcore::nf64(x) as f32, _ => f32::NAN }).collect()),
            _ => return Err("--bench-run needs list ticks".into()),
        }
    }
    if rows.is_empty() {
        return Err("no ticks".into());
    }
    for row in &rows {
        r.advance_f32(row)?; // warm-up pass (also fills caches)
    }
    r.reset();
    let before = hwcore::table_counters(&rt);
    let start = Instant::now();
    let mut i = 0usize;
    for _ in 0..n {
        r.advance_f32(&rows[i])?;
        i += 1;
        if i == rows.len() {
            i = 0;
            r.reset();
        }
    }
    let dt = start.elapsed().as_secs_f64();
    let weights: usize = rt.layers.iter().map(|l| l.weights.len()).sum();
    let mut extra = String::new();
    if let Some(s) = &stats {
        extra = format!(",\"cse\":{{\"ops_before\":{},\"ops_after\":{},\"weights_before\":{},\"weights_after\":{},\"blocked_by_checks\":{},\"opt_ms\":{:.3}}}", s.ops_before, s.ops_after, s.weights_before, s.weights_after, s.blocked_by_checks, opt_ms);
    }
    if let Some(t) = &tstats {
        let (h, m) = hwcore::table_counters(&rt);
        let (h, m) = (h - before.0, m - before.1);
        let rate = if h + m > 0 { 100.0 * h as f64 / (h + m) as f64 } else { 0.0 };
        extra.push_str(&format!(",\"table\":{{\"regions\":{},\"ops_replaced\":{},\"ops_before\":{},\"ops_after\":{},\"entries\":{},\"largest_region\":{},\"max_cells\":{},\"train_ticks\":{},\"hits\":{h},\"misses\":{m},\"hit_rate_pct\":{rate:.2}}}", t.regions, t.ops_replaced, t.ops_before, t.ops_after, t.entries, t.largest_region, t.max_cells, t.train_ticks));
    }
    if let Some(info) = r.accel_info() {
        extra.push_str(&format!(",\"accel\":{info}"));
    }
    Ok(format!("{{\"ticks\":{n},\"seconds\":{dt:.6},\"ns_per_tick\":{:.1},\"ops\":{},\"weights\":{weights}{extra}}}\n", dt * 1e9 / n as f64, rt.ops.len()))
}

fn compile_bench(path: &str, n: u64) -> Result<String, String> {
    let doc: Value = parse_deep(path)?;
    let t0 = Instant::now();
    let first = compile(&doc, &[]).map_err(|e| e.message)?;
    let first_ms = t0.elapsed().as_secs_f64() * 1e3;
    let ops = first.ops.len();
    drop(first);
    let t1 = Instant::now();
    for _ in 0..n {
        let p = compile(&doc, &[]).map_err(|e| e.message)?;
        std::hint::black_box(&p);
    }
    let mean_ms = t1.elapsed().as_secs_f64() * 1e3 / n as f64;
    hwcore::forget_json(doc);
    Ok(format!("{{\"ops\":{ops},\"first_ms\":{first_ms:.3},\"mean_ms\":{mean_ms:.3},\"n\":{n}}}\n"))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|s| s == "--multi") {
        match multi::run(&args[1..]) {
            Ok(result) => println!("{result}"),
            Err(e) => fail(e),
        }
        return;
    }
    let hwt = args.first().is_some_and(|s| s == "--hwt");
    if hwt || args.first().map(|s| s.as_str()) == Some("--circuit") {
        let usage = if hwt {
            "사용법  hwrun --hwt 파일.hwt [--export out.hwc] [--ticks N] [--knob 이름=값]"
        } else {
            "usage: hwrun --circuit <circuit.json> [--noinputs] [--export out.hwc] [--inputs stream.json] [--opt cse,incr,table] [--train stream.json]"
        };
        let path = match args.get(1) {
            Some(p) => p.clone(),
            None => fail(usage),
        };
        let o = parse_opts(&args[2..], usage, hwt);
        match run_circuit(&path, &o, hwt) {
            Ok(s) => {
                print!("{s}");
                return;
            }
            Err(m) => fail(m),
        }
    }
    if args.first().map(|s| s.as_str()) == Some("--stream") {
        let usage = "usage: hwrun --stream <circuit.json> [--opt cse,incr] [--train stream.json]  (one tick per stdin line)";
        let path = match args.get(1) {
            Some(p) => p.clone(),
            None => fail(usage),
        };
        let o = parse_opts(&args[2..], usage, false);
        match stream(&path, &o) {
            Ok(()) => return,
            Err(m) => fail(m),
        }
    }
    if args.first().map(|s| s.as_str()) == Some("--bench-run") {
        let usage = "usage: hwrun --bench-run N <circuit.json> [--inputs stream.json] [--opt cse,incr,table] [--train stream.json]";
        let n = args.get(1).and_then(|s| s.parse::<u64>().ok()).filter(|&n| n > 0).unwrap_or_else(|| fail(usage));
        let path = args.get(2).cloned().unwrap_or_else(|| fail(usage));
        let o = parse_opts(&args[3..], usage, false);
        match bench_run(&path, n, &o) {
            Ok(s) => {
                print!("{s}");
                return;
            }
            Err(m) => fail(m),
        }
    }
    if args.first().map(|s| s.as_str()) == Some("--compile-bench") {
        let n = args.get(1).and_then(|s| s.parse::<u64>().ok()).filter(|&n| n > 0);
        match (n, args.get(2)) {
            (Some(n), Some(path)) if args.len() == 3 => {
                let path = path.clone();
                match compile_bench(&path, n) {
                    Ok(s) => {
                        print!("{s}");
                        return;
                    }
                    Err(m) => fail(m),
                }
            }
            _ => fail("usage: hwrun --compile-bench N <circuit.json>"),
        }
    }
    let (bench_n, rest): (Option<u64>, &[String]) = if args.first().map(|s| s.as_str()) == Some("--bench") {
        match args.get(1).and_then(|s| s.parse::<u64>().ok()) {
            Some(n) if n > 0 => (Some(n), &args[2..]),
            _ => fail("usage: hwrun --bench N <circuit.hwc> <example.json>"),
        }
    } else {
        (None, &args[..])
    };
    if rest.len() != 2 {
        fail("usage: hwrun [--bench N] <circuit.hwc> <example.json>");
    }
    let res = (|| -> Result<(), HwError> {
        let c = Circuit::from_file(&rest[0])?;
        let text = std::fs::read_to_string(&rest[1]).map_err(|e| HwError::Run(format!("cannot read {}: {e}", rest[1])))?;
        // 글 회로와 같은 방법으로 읽어 정수 꼴로 적은 -0도 부호를 유지한다.
        let doc = hwcore::parse_json(text.as_bytes()).map_err(|e| HwError::Run(format!("bad json: {e}")))?;
        let doc = std::mem::ManuallyDrop::new(doc);
        let names: Vec<&str> = c.input_cells().iter().map(|&i| c.cells[i].name.as_str()).collect();
        let ticks = load_ticks(&names, &doc)?;
        match bench_n {
            Some(n) => bench(&c, &ticks, n),
            None => {
                print!("{}", run(&c, &ticks)?);
                Ok(())
            }
        }
    })();
    if let Err(e) = res {
        fail(e);
    }
}
