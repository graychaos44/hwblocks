//! 덩어리 모델 라우터 시제품(코어 밖). model: 읽기, plan: 임시 계획, engine: 실행, reference: 독립 기준 실행.
pub mod batch;
pub mod engine;
pub mod model;
pub mod plan;
pub mod reference;

use serde_json::{json, Value};

pub fn finding_json(f: &model::Finding) -> Value {
    json!({"severity": f.severity, "kind": f.kind, "at": f.at, "message": f.message, "fix": f.fix})
}

/// 부착 기록 경로: 모델 옆 <모델>.route.json (모델 파일 자체는 바꾸지 않는다)
pub fn attach_path(model: &std::path::Path) -> std::path::PathBuf {
    let mut s = model.as_os_str().to_owned();
    s.push(".route.json");
    s.into()
}

pub const REQUIRED_STEPS: [&str; 6] = ["plan", "check", "review", "run", "verify", "route-verify"];

/// 부착 기록이 지금 모델·계획과 맞는지. 맞지 않으면 이유.
pub fn attached_ok(model: &std::path::Path, plan: &plan::Plan) -> Result<Value, String> {
    let p = attach_path(model);
    let text = std::fs::read_to_string(&p).map_err(|_| format!("부착 기록 {} 이 없습니다. 먼저 hw.js build 로 검사·부착하세요", p.display()))?;
    let rec: Value = serde_json::from_str(&text).map_err(|e| format!("부착 기록 {} 을 읽을 수 없습니다: {e}", p.display()))?;
    if rec["format"] != "hwroute-attach/1" || rec["status"] != "부착" { return Err("부착 기록의 상태가 '부착' 이 아닙니다".into()); }
    let name = model.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if rec["model"] != name.as_str() { return Err(format!("부착 기록은 모델 {} 의 것입니다(지금 {name}). 다른 모델의 통과 기록은 쓰지 않습니다. hw.js build 로 이 모델을 검사하세요", rec["model"])); }
    if rec["structure_hash"] != plan.structure_hash { return Err(format!("모델 구조가 바뀌었습니다(기록 {}, 지금 {}). 예전 통과 기록은 쓰지 않습니다. hw.js build 로 다시 검사하세요", rec["structure_hash"], plan.structure_hash)); }
    if rec["lane_hash"] != plan.lane_hash { return Err("연결 선 목록이 부착 때와 다릅니다. hw.js build 로 다시 검사하세요".into()); }
    for s in REQUIRED_STEPS {
        if rec["steps"][s] != "통과" { return Err(format!("필수 단계 {s} 가 '통과' 가 아닙니다({}). 검증 미완료", rec["steps"][s])); }
    }
    Ok(rec)
}
