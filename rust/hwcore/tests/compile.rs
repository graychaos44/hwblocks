//! Compiler tests: compile examples/*.json in Rust and compare every tick bit with out/<name>.node.json (JS answer).
//! Skipped when the answer files are missing (out/ is not tracked).
use hwcore::{compile, hex, network_json, ProgramRunner};
use serde_json::Value;
use std::path::Path;

fn load(p: &str) -> Option<Value> {
    let t = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(p)).ok()?;
    serde_json::from_str(&t).ok()
}

#[test]
fn examples_match_js_answers() {
    let mut compared = 0;
    for name in ["toggle", "counter", "table", "counter_full", "duel", "duel_env", "duel_approx", "connect4"] {
        let (Some(circuit), Some(answer)) = (load(&format!("examples/{name}.json")), load(&format!("out/{name}.node.json"))) else { continue };
        let program = compile(&circuit, &[]).expect("compile");
        assert_eq!(network_json(&program), answer["network"], "{name}: network");
        let mut r = ProgramRunner::new(&program);
        let ticks = circuit["inputs"].as_array().unwrap();
        for (t, input) in ticks.iter().enumerate() {
            r.advance(input).expect("advance");
            let bits = &answer["ticks"][t]["bits"];
            for (c, v) in program.cells.iter().zip(r.cells()) {
                assert_eq!(Value::String(hex(*v)), bits["cells"][&c.name], "{name} tick {t} cell {}", c.name);
            }
            for (i, o) in program.outputs.iter().enumerate() {
                assert_eq!(Value::String(hex(r.output(i))), bits["outputs"][&o.0], "{name} tick {t} output {}", o.0);
            }
        }
        compared += 1;
    }
    eprintln!("compared {compared} examples");
}

#[test]
fn bad_circuits_are_errors_not_panics() {
    for text in [
        r#"{}"#,
        r#"{"version":1,"parts":[null],"cells":[],"outputs":[]}"#,
        r#"{"version":1,"parts":[{"id":"a","op":"affine","terms":[["a",1]]}],"cells":[],"outputs":[]}"#,
        r#"{"version":1,"parts":[{"id":"a","op":"divide","value":"a","divisor":3}],"cells":[],"outputs":[]}"#,
        r#"{"version":1,"parts":[{"id":"a","op":"index","index":"a","candidates":[]}],"cells":[],"outputs":[]}"#,
    ] {
        let v: Value = serde_json::from_str(text).unwrap();
        assert!(compile(&v, &[]).is_err(), "{text}");
    }
}

#[test]
fn exported_hwc_is_byte_identical_to_python_files() {
    let mut compared = 0;
    for name in ["toggle", "counter", "table", "counter_full", "duel", "duel_env", "duel_approx", "connect4"] {
        let Some(circuit) = load(&format!("examples/{name}.json")) else { continue };
        let want = match std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../out/{name}.hwc"))) {
            Ok(b) => b,
            Err(_) => continue,
        };
        let program = compile(&circuit, &[]).expect("compile");
        assert_eq!(hwcore::export_hwc(&program), want, "{name}.hwc");
        compared += 1;
    }
    eprintln!("compared {compared} .hwc files");
}

#[test]
fn json_numbers_follow_json_parse() {
    use hwcore::{nf64, parse_json};
    let v = parse_json(br#"[-0, -0.0, 1e999, -1e999, 1e-46, -1e-46, 5e-324, 12345678901234567890, 0.1]"#).unwrap();
    let xs: Vec<f64> = v.as_array().unwrap().iter().map(|n| match n { Value::Number(n) => nf64(n), _ => f64::NAN }).collect();
    assert!(xs[0] == 0.0 && xs[0].is_sign_negative());
    assert!(xs[1] == 0.0 && xs[1].is_sign_negative());
    assert_eq!(xs[2], f64::INFINITY);
    assert_eq!(xs[3], f64::NEG_INFINITY);
    assert_eq!(xs[4], 1e-46);
    assert_eq!(xs[4] as f32, 0.0f32); // number() rounds to f32: +0
    assert!(xs[5] as f32 == 0.0 && (xs[5] as f32).is_sign_negative()); // -0
    assert_eq!(xs[6], 5e-324);
    assert_eq!(xs[7], 12345678901234567890f64);
    assert_eq!(xs[8], 0.1);
    for bad in ["", "[", "[1,]", "{\"a\":1,}", "01", "1.", "+1", "\"\\x\"", "nul", "[1] 2"] {
        assert!(parse_json(bad.as_bytes()).is_err(), "{bad}");
    }
}

#[test]
fn deep_json_and_deep_chains_do_not_need_a_big_stack() {
    // default test threads have a 2 MiB stack
    let n = 200_000;
    let deep = format!("{}{}", "[".repeat(n), "]".repeat(n));
    let v = hwcore::parse_json(deep.as_bytes()).unwrap();
    hwcore::forget_json(v);
    let mut parts = vec![r#"{"id":"x","op":"source"}"#.to_string()];
    let mut body = Vec::new();
    for i in 0..n {
        let prev = if i == 0 { "x".to_string() } else { format!("p{}", i - 1) };
        body.push(format!(r#"{{"id":"p{i}","op":"affine","terms":[["{prev}",1]],"bias":1}}"#));
    }
    body.reverse();
    parts.extend(body);
    let text = format!(
        r#"{{"version":1,"cells":[{{"id":"x","name":"x","policy":1,"min":0,"max":1,"grid":1,"initial":0}}],"parts":[{}],"outputs":[{{"name":"o","value":"p{}"}}]}}"#,
        parts.join(","),
        n - 1
    );
    let circuit = hwcore::parse_json(text.as_bytes()).unwrap();
    let program = compile(&circuit, &[]).expect("compile");
    assert_eq!(program.ops.len(), n);
    assert_eq!(program.layers.len(), n);
}

#[test]
fn reuse_passes_keep_bits() {
    // cse and incr (and both) give the same cells, next cells and outputs as the plain runner, ticks cycled and reversed
    for name in ["counter_full", "duel", "connect4", "table", "toggle"] {
        let Some(circuit) = load(&format!("examples/{name}.json")) else { continue };
        let program = compile(&circuit, &[]).expect("compile");
        let (rewritten, st) = hwcore::cse(&program);
        assert!(st.ops_after <= st.ops_before);
        let ticks = circuit["inputs"].as_array().unwrap();
        let seq: Vec<&Value> = ticks.iter().chain(ticks.iter().rev()).chain(ticks.iter()).collect();
        let mut plain = ProgramRunner::new(&program);
        for (label, prog, incr) in [("cse", &rewritten, false), ("incr", &program, true), ("cse+incr", &rewritten, true)] {
            plain.reset();
            let mut other = ProgramRunner::new(prog);
            if incr {
                other.enable_incr();
            }
            for (t, input) in seq.iter().enumerate() {
                plain.advance(input).unwrap();
                other.advance(input).unwrap();
                assert_eq!(plain.cells(), other.cells(), "{name} {label} tick {t} cells");
                assert_eq!(plain.next_cells(), other.next_cells(), "{name} {label} tick {t} next");
                for i in 0..plain.output_count() {
                    assert_eq!(plain.output(i).to_bits(), other.output(i).to_bits(), "{name} {label} tick {t} output {i}");
                }
            }
            plain.reset();
        }
    }
}

#[test]
fn tables_keep_bits_with_hits_and_misses() {
    // tables trained on the first half of the ticks only: later patterns miss and run the region operations
    for name in ["counter_full", "duel", "connect4", "table", "toggle"] {
        let Some(circuit) = load(&format!("examples/{name}.json")) else { continue };
        let program = compile(&circuit, &[]).expect("compile");
        let (rewritten, _) = hwcore::cse(&program);
        let ticks = circuit["inputs"].as_array().unwrap();
        let train: Vec<Value> = ticks[..ticks.len() / 2].to_vec();
        let (tabled, st) = hwcore::build_tables(&rewritten, &hwcore::TableCfg::default(), &train).expect("tables");
        assert!(st.ops_after <= st.ops_before);
        for incr in [false, true] {
            let mut plain = ProgramRunner::new(&program); // fresh runners for each variant (cells with memory)
            let mut other = ProgramRunner::new(&tabled);
            if incr {
                other.enable_incr();
            }
            for (t, input) in ticks.iter().chain(ticks.iter().rev()).enumerate() {
                plain.advance(input).unwrap();
                other.advance(input).unwrap();
                assert_eq!(plain.cells(), other.cells(), "{name} incr={incr} tick {t}");
                assert_eq!(plain.next_cells(), other.next_cells(), "{name} incr={incr} tick {t} next");
                for i in 0..plain.output_count() {
                    assert_eq!(plain.output(i).to_bits(), other.output(i).to_bits(), "{name} incr={incr} tick {t} output {i}");
                }
            }
        }
    }
}
