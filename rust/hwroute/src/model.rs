//! 덩어리 모델 파일(.hwm.json)을 읽는다. 읽기만 하고 아무것도 쓰지 않는다.
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const FORMAT: &str = "hwblocks-chunk-model/1";

#[derive(Clone, Debug)]
pub struct Source { pub name: String, pub w: usize, pub h: usize, pub min: f64, pub max: f64 }
#[derive(Clone, Debug)]
pub struct Kind { pub name: String, pub circuit: PathBuf, pub text: String }
#[derive(Clone, Debug)]
pub struct Group { pub name: String, pub kind: String, pub over: String, pub tile: (usize, usize) }
#[derive(Clone, Debug)]
pub struct Wire {
    pub at: String, pub rule: String, pub from: String, pub to: String, pub radius: usize, pub pad: f64, pub timing: String,
    /// 모델에 실제로 적힌 키(알리기·이름 맞춤에서 쓰지 않는 키가 있으면 모호하다고 막는다)
    pub keys: Vec<String>,
    /// 이름 맞춤에서 요청한 이름 범위(없으면 두 무리의 모든 같은 이름)
    pub names: Option<Vec<String>>,
}
#[derive(Clone, Debug)]
pub struct Model {
    pub path: PathBuf,
    pub sources: Vec<Source>,
    pub kinds: Vec<Kind>,
    pub groups: Vec<Group>,
    pub wires: Vec<Wire>,
    pub prev_value: f32,
    /// 모델 파일과 덩어리 회로 원문 전체의 해시: 구조가 바뀌면 달라진다.
    pub structure_hash: String,
}

/// 읽기 실패와 형식 오류: (위치, 내용, 고칠 곳)
#[derive(Clone, Debug)]
pub struct Finding { pub severity: &'static str, pub kind: &'static str, pub at: String, pub message: String, pub fix: String }

pub fn err(kind: &'static str, at: impl Into<String>, message: impl Into<String>, fix: impl Into<String>) -> Finding {
    Finding { severity: "오류", kind, at: at.into(), message: message.into(), fix: fix.into() }
}

pub fn fnv64(h: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(h, |h, &b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}
pub const FNV0: u64 = 0xcbf29ce484222325;

pub fn is_chunk_model(path: &Path) -> bool {
    path.to_string_lossy().ends_with(".hwm.json")
}

fn num(v: &Value, at: &str, f: &mut Vec<Finding>) -> Option<f64> {
    match v.as_f64() { Some(x) if x.is_finite() => Some(x), _ => { f.push(err("형식", at, "숫자가 필요합니다", format!("{at} 에 숫자를 쓰세요"))); None } }
}
fn uint(v: &Value, at: &str, f: &mut Vec<Finding>) -> Option<usize> {
    match v.as_u64() { Some(x) if x > 0 => Some(x as usize), _ => { f.push(err("형식", at, "1 이상의 정수가 필요합니다", format!("{at} 에 양의 정수를 쓰세요"))); None } }
}
fn text<'a>(v: &'a Value, at: &str, f: &mut Vec<Finding>) -> Option<&'a str> {
    match v.as_str() { Some(s) => Some(s), None => { f.push(err("형식", at, "글자가 필요합니다", format!("{at} 에 이름을 쓰세요"))); None } }
}

pub fn load(path: &Path) -> Result<Model, Vec<Finding>> {
    let p = path.display().to_string();
    let bytes = std::fs::read(path).map_err(|e| vec![err("파일", &p, format!("모델을 읽을 수 없습니다: {e}"), "경로를 확인하세요")])?;
    let doc: Value = serde_json::from_slice(&bytes).map_err(|e| vec![err("형식", &p, format!("JSON 오류: {e}"), "모델 파일의 JSON 문법을 고치세요")])?;
    let mut f = Vec::new();
    if doc["format"].as_str() != Some(FORMAT) {
        f.push(err("형식", format!("{p}#format"), format!("format 이 {FORMAT} 이 아닙니다"), format!("\"format\": \"{FORMAT}\" 을 넣으세요")));
        return Err(f);
    }
    let base = path.parent().unwrap_or(Path::new("."));
    let mut hash = fnv64(FNV0, &bytes);
    let mut m = Model { path: path.to_path_buf(), sources: vec![], kinds: vec![], groups: vec![], wires: vec![], prev_value: 0.0, structure_hash: String::new() };
    for (name, s) in doc["sources"].as_object().into_iter().flatten() {
        let at = format!("{p}#sources.{name}");
        if let (Some(w), Some(h), Some(min), Some(max)) = (uint(&s["w"], &format!("{at}.w"), &mut f), uint(&s["h"], &format!("{at}.h"), &mut f), num(&s["min"], &format!("{at}.min"), &mut f), num(&s["max"], &format!("{at}.max"), &mut f)) {
            m.sources.push(Source { name: name.clone(), w, h, min, max });
        }
    }
    for (name, k) in doc["kinds"].as_object().into_iter().flatten() {
        let at = format!("{p}#kinds.{name}.circuit");
        if let Some(c) = text(&k["circuit"], &at, &mut f) {
            let cp = base.join(c);
            match std::fs::read_to_string(&cp) {
                Ok(t) => { hash = fnv64(fnv64(hash, c.as_bytes()), t.as_bytes()); m.kinds.push(Kind { name: name.clone(), circuit: cp, text: t }); }
                Err(e) => f.push(err("파일", &at, format!("덩어리 회로 {} 를 읽을 수 없습니다: {e}", cp.display()), "kinds 의 circuit 경로를 고치세요")),
            }
        }
    }
    for (name, g) in doc["groups"].as_object().into_iter().flatten() {
        let at = format!("{p}#groups.{name}");
        // 그룹 이름은 계획을 펼칠 때 파일 이름의 한 부분으로 사용한다.
        if name.trim().is_empty() || name.contains(['/', '\\']) || name.chars().any(char::is_control)
            || matches!(name.as_str(), "." | "..")
        {
            f.push(err("형식", &at, "무리 이름을 파일 이름으로 쓸 수 없습니다", "경로가 없는 이름을 사용하세요"));
            continue;
        }
        let tile = g["tile"].as_array().filter(|a| a.len() == 2).and_then(|a| Some((a[0].as_u64()? as usize, a[1].as_u64()? as usize))).filter(|t| t.0 > 0 && t.1 > 0);
        if tile.is_none() { f.push(err("형식", format!("{at}.tile"), "tile 은 [가로, 세로] 양의 정수 둘이어야 합니다", format!("{at}.tile 을 [1, 1] 같은 꼴로 쓰세요"))); }
        if let (Some(kind), Some(over), Some(tile)) = (text(&g["kind"], &format!("{at}.kind"), &mut f), text(&g["over"], &format!("{at}.over"), &mut f), tile) {
            m.groups.push(Group { name: name.clone(), kind: kind.into(), over: over.into(), tile });
        }
    }
    for (i, w) in doc["wires"].as_array().into_iter().flatten().enumerate() {
        let at = format!("{p}#wires[{i}]");
        let rule = text(&w["rule"], &format!("{at}.rule"), &mut f).unwrap_or("").to_string();
        let from = text(&w["from"], &format!("{at}.from"), &mut f).unwrap_or("").to_string();
        let to = text(&w["to"], &format!("{at}.to"), &mut f).unwrap_or("").to_string();
        let timing = w["timing"].as_str().unwrap_or("").to_string();
        let radius = w.get("radius").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let pad = w.get("pad").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let keys: Vec<String> = w.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
        let names = match w.get("names") {
            None => None,
            Some(v) => match v.as_array().map(|a| a.iter().map(|x| x.as_str().map(String::from)).collect::<Option<Vec<_>>>()) {
                Some(Some(list)) if !list.is_empty() => Some(list),
                _ => { f.push(err("형식", format!("{at}.names"), "names 는 비지 않은 이름 글자 목록이어야 합니다", format!("{at}.names 를 [\"합\"] 같은 꼴로 쓰세요"))); None }
            },
        };
        m.wires.push(Wire { at, rule, from, to, radius, pad, timing, keys, names });
    }
    m.prev_value = doc["reset"]["prev_value"].as_f64().unwrap_or(0.0) as f32;
    if m.groups.is_empty() { f.push(err("형식", format!("{p}#groups"), "복제할 덩어리 무리가 없습니다", "groups 에 덩어리 무리를 하나 이상 쓰세요")); }
    m.structure_hash = format!("{hash:016x}");
    if f.is_empty() { Ok(m) } else { Err(f) }
}
