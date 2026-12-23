//! 목록 파일을 기준으로 각 회로를 한 번씩 읽고 공통 입력 목록을 실행한다.
use super::{load_ticks, parse_deep};
use hwcore::multi::{Arbiter, Member, MultiRunner};
use hwcore::{compile, export_hwc, hex, parse_hwt, Circuit};
use serde_json::{json, Value};
use std::path::Path;

// 여러 파일의 원문을 실행이 끝날 때까지 쌓아 두지 않는다. 깊은 JSON도 재귀 없이 해제한다.
fn release_json(doc: Value) {
    let mut stack = vec![doc];
    while let Some(value) = stack.pop() {
        match value {
            Value::Array(items) => stack.extend(items),
            Value::Object(fields) => stack.extend(fields.into_iter().map(|(_, v)| v)),
            _ => {}
        }
    }
}

fn read_circuit(path: &Path) -> Result<Circuit, String> {
    let file = path.to_str().ok_or("회로 경로를 읽을 수 없습니다")?;
    let program = match path.extension().and_then(|s| s.to_str()) {
        Some("hwc") => return Circuit::from_file(file).map_err(|e| e.to_string()),
        Some("hwt") => {
            let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
            parse_hwt(&text).map_err(|e| e.to_string())?.program
        }
        Some("json") => {
            let doc = parse_deep(file)?;
            let result = compile(&doc, &[]);
            release_json(doc);
            result.map_err(|e| e.message)?
        }
        _ => return Err("회로 파일은 .hwc, .hwt 또는 .json이어야 합니다".into()),
    };
    Circuit::from_bytes(&export_hwc(&program)).map_err(|e| e.to_string())
}

pub(super) fn run(args: &[String]) -> Result<Value, String> {
    let (file, mode) = match args {
        [file] => (file, "order"),
        [file, flag, mode] if flag == "--arbiter" => (file, mode.as_str()),
        _ => return Err("사용법  hwrun --multi 목록.json [--arbiter order|priority|score]".into()),
    };
    let arbiter = match mode {
        "order" => Arbiter::Order,
        "priority" => Arbiter::Priority,
        "score" => Arbiter::Score,
        _ => return Err(format!("알 수 없는 중재 방식 ({mode})")),
    };
    let base = Path::new(file).parent().unwrap_or(Path::new("."));
    let doc = parse_deep(file)?;
    let result = run_ticks(base, &doc, arbiter);
    release_json(doc);
    let mut report = json!({"version": 1, "arbiter": mode});
    report["ticks"] = Value::Array(result?);
    Ok(report)
}

fn run_ticks(base: &Path, doc: &Value, arbiter: Arbiter) -> Result<Vec<Value>, String> {
    let specs = doc["circuits"].as_array().ok_or("circuits 목록이 필요합니다")?;
    let mut circuits = Vec::new();
    for (i, spec) in specs.iter().enumerate() {
        let file = spec["file"].as_str().ok_or_else(|| format!("{}번째 회로에 file이 필요합니다", i + 1))?;
        circuits.push(read_circuit(&base.join(file)).map_err(|e| format!("{file} ({e})"))?);
    }
    let mut members = Vec::new();
    for (spec, circuit) in specs.iter().zip(&circuits) {
        let name = spec["name"].as_str().ok_or("회로에 name이 필요합니다")?;
        let priority = match spec.get("priority") {
            Some(p) => p
                .as_i64()
                .and_then(|n| i32::try_from(n).ok())
                .ok_or_else(|| format!("{name} 회로의 priority는 32비트 정수여야 합니다"))?,
            None => 0,
        };
        let score = match spec.get("score") {
            Some(s) => Some(s.as_str().ok_or_else(|| format!("{name} 회로의 score에 출력 이름이 필요합니다"))?),
            None => None,
        };
        members.push(Member { name, circuit, priority, score });
    }
    let mut runner = MultiRunner::new(&members, arbiter).map_err(|e| e.to_string())?;
    let inputs = load_ticks(runner.input_names(), doc).map_err(|e| e.to_string())?;
    let mut ticks = Vec::with_capacity(inputs.len());
    for (i, row) in inputs.into_iter().enumerate() {
        let tick = runner.advance(&row).map_err(|e| format!("{}번째 틱 ({e})", i + 1))?;
        let mut result = json!({"tick": tick, "bits": {"outputs": {}}, "winners": {}});
        for selected in runner.outputs() {
            result["bits"]["outputs"][selected.name] = Value::String(hex(selected.value));
            result["winners"][selected.name] = Value::String(selected.source.into());
        }
        ticks.push(result);
    }
    Ok(ticks)
}
