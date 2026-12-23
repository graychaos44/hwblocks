//! 임시 연결 계획: 모델 명세(덩어리 종류, 복제, 연결 규칙)에서 실제 입력·출력 대응, 실행 단계, 작업자 구간을 만든다.
//! 원본 파일은 읽기만 한다. 결정할 수 없는 연결은 임의로 만들지 않고 진단만 낸다.
use crate::model::{err, fnv64, Finding, Model, FNV0};
use hwcore::{parse_hwt, Program};
use std::collections::{BTreeMap, HashMap};

pub const PAD: u32 = u32::MAX;

#[derive(Clone, Debug, PartialEq)]
pub enum Src {
    /// 원천(화면 같은 입력) 번호
    Source(usize),
    /// (무리 번호, 출력 번호)
    Group(usize, usize),
}

#[derive(Clone, Debug)]
pub struct WirePlan {
    pub at: String,
    pub rule: String,
    pub src: Src,
    pub prev: bool,
    pub dst: usize,
    pub port: String,
    pub pad: f32,
    pub fan: usize,
    /// 받는 복제본마다 fan 개: 보내는 쪽 평면 번호 또는 PAD
    pub lanes: Vec<u32>,
}

#[derive(Debug)]
pub struct GroupPlan {
    pub name: String,
    pub kind: String,
    pub source: usize,
    pub tile: (usize, usize),
    pub nx: usize,
    pub ny: usize,
    /// 컴파일된 덩어리 회로. Program 은 표 계수기(Cell) 때문에 Sync 가 아니라 잠금으로 감싸고, 작업자마다 사본을 꺼낸다.
    pub program: std::sync::Mutex<Program>,
    /// 회로 입력 칸 이름(io 순서)
    pub input_names: Vec<String>,
    /// 회로 입력 칸 순서(io)마다 (연결 번호, 그 연결의 몇 번째 선)
    pub io_bind: Vec<(usize, usize)>,
    pub outputs: Vec<String>,
    /// 덩어리 회로 원문(틀을 채운 뒤). 검증 도구에 넘긴다.
    pub expanded: String,
    pub stage: usize,
}
impl GroupPlan {
    pub fn count(&self) -> usize { self.nx * self.ny }
    pub fn program(&self) -> Program { self.program.lock().unwrap().clone() }
}

#[derive(Debug)]
pub struct Plan {
    pub structure_hash: String,
    pub sources: Vec<(String, usize, usize)>,
    pub groups: Vec<GroupPlan>,
    pub wires: Vec<WirePlan>,
    pub stages: Vec<Vec<usize>>,
    pub prev_value: f32,
    /// 작업자 나눔 단위가 되는 무리(가장 큰 tile)
    pub unit_group: usize,
    pub connections: usize,
    pub lane_hash: String,
    pub notes: Vec<Finding>,
    /// 이름 맞춤이 이은 것
    pub matched: Vec<Matched>,
}

/// 틀 자리 채우기: {{P.count}}, {{P.last}}, {{P.list:글}}(글의 # 을 0..count-1 로 바꿔 ", " 로 잇는다)
fn expand(text: &str, fans: &BTreeMap<String, usize>, at: &str) -> Result<String, Finding> {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find("{{") {
        out.push_str(&rest[..i]);
        let j = rest[i..].find("}}").ok_or_else(|| err("틀", at, "{{ 를 닫는 }} 가 없습니다", "덩어리 회로 틀의 {{...}} 를 닫으세요"))? + i;
        let inner = &rest[i + 2..j];
        let (head, arg) = match inner.split_once(':') { Some((h, a)) => (h, Some(a)), None => (inner, None) };
        let (port, what) = head.split_once('.').ok_or_else(|| err("틀", at, format!("틀 자리 {{{{{inner}}}}} 를 알 수 없습니다"), "{{포트.count}}, {{포트.last}}, {{포트.list:글}} 중 하나로 쓰세요"))?;
        let n = *fans.get(port).ok_or_else(|| err("결정 불가", at, format!("틀 자리 {{{{{inner}}}}} 의 포트 '{port}' 로 들어오는 연결 규칙이 없어 입력 수를 정할 수 없습니다"), format!("모델 wires 에 이 덩어리의 '{port}' 포트로 가는 연결을 넣으세요")))?;
        match (what, arg) {
            ("count", None) => out.push_str(&n.to_string()),
            ("last", None) => out.push_str(&(n - 1).to_string()),
            ("list", Some(a)) => out.push_str(&(0..n).map(|k| a.replace('#', &k.to_string())).collect::<Vec<_>>().join(", ")),
            _ => return Err(err("틀", at, format!("틀 자리 {{{{{inner}}}}} 를 알 수 없습니다"), "{{포트.count}}, {{포트.last}}, {{포트.list:글}} 중 하나로 쓰세요")),
        }
        rest = &rest[j + 2..];
    }
    out.push_str(rest);
    Ok(out)
}

/// 입력 칸 이름이 포트 P 의 몇 번째 선인지: P(하나짜리), P3, P[0,3], P[r,c](열 수는 cols)
pub fn port_index(name: &str, port: &str) -> Option<(usize, usize)> {
    let rest = name.strip_prefix(port)?;
    // 입력 하나짜리 포트(알리기)는 이름이 포트 이름 그대로여도 된다.
    if rest.is_empty() { return Some((0, 0)); }
    if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()) {
        return Some((0, rest.parse().ok()?));
    }
    let inner = rest.strip_prefix('[')?.strip_suffix(']')?;
    let (a, b) = inner.split_once(',')?;
    Some((a.trim().parse().ok()?, b.trim().parse().ok()?))
}

struct Endpoint { group: usize, port: String }

/// 계획 안의 연결 규칙 한 줄(모델 규칙 또는 이름 맞춤이 펼친 것)
struct Spec { at: String, rule: String, from: String, timing: String, pad: f64 }

/// 이름 맞춤이 실제로 이은 것(check 에서 읽기만으로 보여 준다)
#[derive(Clone, Debug)]
pub struct Matched { pub at: String, pub from: String, pub to: String, pub via: &'static str, pub timing: String, pub range: Option<(f64, f64, bool)> }

/// 굵은(상위) 단위 -> 잘게 나뉜(하위) 단위가 정해지는지. same_ok 면 같은 단위도 받는다(이름 맞춤의 같은 자리).
fn coarse_to_fine(src: (usize, usize), dst: (usize, usize), at: &str, what: &str, same_ok: bool) -> Result<(), Finding> {
    if src == dst {
        return if same_ok { Ok(()) } else { Err(err("결정 불가", at, format!("{what} 규칙의 보내는 쪽과 받는 쪽 단위가 같습니다 {src:?}: 상위·하위가 정해지지 않습니다"), "같은 단위끼리는 neighbor(radius 0)를 쓰세요")) };
    }
    if src.0 < dst.0 || src.1 < dst.1 {
        return Err(err("방향", at, format!("{what} 규칙은 상위(굵은) 무리에서 하위(잘게 나뉜) 무리로만 갑니다: 보내는 쪽 단위 {src:?}, 받는 쪽 tile {dst:?}"), "하위 -> 상위는 gather(모으기)를 쓰고, from·to 방향을 확인하세요"));
    }
    if src.0 % dst.0 != 0 || src.1 % dst.1 != 0 {
        return Err(err("결정 불가", at, format!("{what} 규칙은 보내는 쪽 단위 {src:?} 가 받는 쪽 tile {dst:?} 의 배수여야 받는 칸마다 상위 칸 하나가 정해집니다"), "tile 을 배수 관계로 고치세요"));
    }
    Ok(())
}

/// 선 하나의 정적 범위(최소, 최대, 정수인지). 표 읽기 등 모르는 꼴이면 None.
pub fn wire_range(p: &Program, w: usize) -> Option<(f64, f64, bool)> {
    fn go(p: &Program, w: usize, depth: usize) -> Option<(f64, f64, bool)> {
        if depth > 64 { return None; }
        if w < p.cells.len() { let c = &p.cells[w]; return Some((c.min, c.max, c.grid == Some(1.0))); }
        let op = p.ops.iter().find(|o| o.wire == w)?;
        let aff = |terms: &[(usize, f32)], bias: f32| -> Option<(f64, f64, bool)> {
            let (mut lo, mut hi, mut int) = (bias as f64, bias as f64, (bias as f64).fract() == 0.0);
            for &(t, k) in terms {
                let (a, b, i) = go(p, t, depth + 1)?;
                let k = k as f64;
                lo += (k * a).min(k * b); hi += (k * a).max(k * b);
                int &= i && k.fract() == 0.0;
            }
            Some((lo, hi, int))
        };
        match op.kind {
            hwcore::Kind::Affine => aff(&op.terms, op.bias),
            hwcore::Kind::Boolean => { let (a, b, _) = aff(&op.terms, op.bias)?; Some((a.round(), b.round(), true)) }
            hwcore::Kind::Reglu => {
                let (a, b, i) = aff(&op.terms, op.bias)?;
                let (ga, gb, gi) = aff(&op.gate, op.gate_bias)?;
                let (ga, gb) = (ga.max(0.0), gb.max(0.0));
                let c = [a * ga, a * gb, b * ga, b * gb];
                Some((c.iter().cloned().fold(f64::INFINITY, f64::min), c.iter().cloned().fold(f64::NEG_INFINITY, f64::max), i && gi))
            }
            hwcore::Kind::Index => {
                let mut r: Option<(f64, f64, bool)> = None;
                for &c in &op.candidates { let (a, b, i) = go(p, c, depth + 1)?; r = Some(match r { None => (a, b, i), Some((x, y, j)) => (x.min(a), y.max(b), j && i) }); }
                r
            }
            _ => None,
        }
    }
    go(p, w, 0)
}

pub fn build(m: &Model) -> Result<Plan, Vec<Finding>> {
    let mut f: Vec<Finding> = Vec::new();
    let mut notes: Vec<Finding> = Vec::new();
    let src_idx: HashMap<&str, usize> = m.sources.iter().enumerate().map(|(i, s)| (s.name.as_str(), i)).collect();
    let grp_idx: HashMap<&str, usize> = m.groups.iter().enumerate().map(|(i, g)| (g.name.as_str(), i)).collect();
    let mp = m.path.display().to_string();

    // 1. 무리: 원천 위의 격자 모양
    let mut shapes = Vec::new();
    for g in &m.groups {
        let at = format!("{mp}#groups.{}", g.name);
        let Some(&s) = src_idx.get(g.over.as_str()) else {
            f.push(err("이름", format!("{at}.over"), format!("원천 '{}' 이 없습니다 (있는 원천: {:?})", g.over, m.sources.iter().map(|s| &s.name).collect::<Vec<_>>()), "sources 에 원천을 넣거나 over 를 고치세요"));
            shapes.push(None); continue;
        };
        let src = &m.sources[s];
        if src.w % g.tile.0 != 0 || src.h % g.tile.1 != 0 {
            f.push(err("모양", format!("{at}.tile"), format!("tile {:?} 이 원천 '{}' {}x{} 를 나누어떨어지게 덮지 못합니다", g.tile, src.name, src.w, src.h), format!("tile 을 {}와 {}의 약수로 고치세요", src.w, src.h)));
            shapes.push(None); continue;
        }
        if !m.kinds.iter().any(|k| k.name == g.kind) {
            f.push(err("이름", format!("{at}.kind"), format!("덩어리 종류 '{}' 가 없습니다", g.kind), "kinds 에 종류를 넣거나 kind 를 고치세요"));
            shapes.push(None); continue;
        }
        shapes.push(Some((s, src.w / g.tile.0, src.h / g.tile.1)));
    }

    // 2. 연결 끝점 풀이와 포트별 입력 수
    // 규칙 목록 사본: 이름 맞춤은 회로를 컴파일한 뒤 실제 연결(fan 1)로 펼쳐 이 목록 끝에 붙인다.
    let mut specs: Vec<Spec> = m.wires.iter().map(|w| Spec { at: w.at.clone(), rule: w.rule.clone(), from: w.from.clone(), timing: w.timing.clone(), pad: w.pad }).collect();
    let parse_end = |s: &str| -> Option<(usize, String)> { let (g, p) = s.split_once('.')?; Some((*grp_idx.get(g)?, p.to_string())) };
    let mut fans: Vec<BTreeMap<String, usize>> = vec![BTreeMap::new(); m.groups.len()];
    let mut seen_port: HashMap<(usize, String), String> = HashMap::new();
    let mut ends: Vec<Option<(Src, Endpoint)>> = Vec::new();
    let mut matches: Vec<(usize, usize, usize)> = Vec::new(); // (규칙 번호, 보내는 무리, 받는 무리)
    for (wi, w) in m.wires.iter().enumerate() {
        if !(w.timing == "now" || w.timing == "prev") {
            f.push(err("시점", format!("{}.timing", w.at), format!("timing '{}' 를 알 수 없습니다", w.timing), "\"now\"(같은 틱) 또는 \"prev\"(직전 틱)로 쓰세요"));
        }
        if w.rule == "match" {
            // 이름 맞춤: from·to 는 무리 이름. 포트 이름은 회로를 컴파일한 뒤 맞춘다.
            let sg = grp_idx.get(w.from.as_str()).copied();
            let dg = grp_idx.get(w.to.as_str()).copied();
            if sg.is_none() { f.push(err("이름", format!("{}.from", w.at), format!("이름 맞춤의 보내는 무리 '{}' 가 없습니다", w.from), "이름 맞춤의 from·to 에는 '무리.포트' 가 아니라 무리 이름만 쓰세요")); }
            if dg.is_none() { f.push(err("이름", format!("{}.to", w.at), format!("이름 맞춤의 받는 무리 '{}' 가 없습니다", w.to), "이름 맞춤의 from·to 에는 '무리.포트' 가 아니라 무리 이름만 쓰세요")); }
            let extra: Vec<&str> = w.keys.iter().map(String::as_str).filter(|k| matches!(*k, "radius" | "pad")).collect();
            if !extra.is_empty() { f.push(err("결정 불가", &w.at, format!("이름 맞춤에 {extra:?} 가 있어 범위가 모호합니다", ), "이름 맞춤은 같은 자리(또는 굵은 무리가 덮는 자리) 하나만 잇습니다. radius·pad 를 빼거나 neighbor 를 쓰세요")); }
            if let (Some(sg), Some(dg)) = (sg, dg) {
                if let (Some(_), Some(_)) = (shapes[sg], shapes[dg]) {
                    if shapes[sg].map(|x| x.0) != shapes[dg].map(|x| x.0) {
                        f.push(err("모양", &w.at, "보내는 쪽과 받는 쪽이 다른 원천 위에 있습니다", "같은 원천 위의 무리끼리 잇으세요"));
                    } else if let Err(e) = coarse_to_fine(m.groups[sg].tile, m.groups[dg].tile, &w.at, "이름 맞춤", true) {
                        f.push(e);
                    } else if extra.is_empty() { matches.push((wi, sg, dg)); }
                }
            }
            ends.push(None);
            continue;
        }
        let dst = parse_end(&w.to);
        let (src, src_unit, src_over): (Option<Src>, (usize, usize), Option<usize>) = if let Some(&s) = src_idx.get(w.from.as_str()) {
            (Some(Src::Source(s)), (1, 1), Some(s))
        } else if let Some((g, out)) = parse_end(&w.from) {
            // 출력 번호는 회로를 컴파일한 뒤 맞춘다. 여기서는 이름을 임시로 0 번에 둔다.
            let _ = out;
            (Some(Src::Group(g, usize::MAX)), m.groups[g].tile, shapes[g].map(|x| x.0))
        } else { (None, (1, 1), None) };
        if src.is_none() { f.push(err("이름", format!("{}.from", w.at), format!("보내는 쪽 '{}' 을 찾을 수 없습니다", w.from), "원천 이름 또는 '무리.출력' 꼴로 쓰세요")); }
        let Some((dg, port)) = dst else {
            f.push(err("이름", format!("{}.to", w.at), format!("받는 쪽 '{}' 을 찾을 수 없습니다", w.to), "'무리.포트' 꼴로 쓰세요")); ends.push(None); continue;
        };
        if let Some(prev) = seen_port.insert((dg, port.clone()), w.at.clone()) {
            f.push(err("중복 연결", format!("{}.to", w.at), format!("포트 '{}' 로 들어오는 연결이 둘입니다 (앞선 연결 {prev})", w.to), "한 포트에는 연결 규칙 하나만 두세요"));
        }
        if matches!(src, Some(Src::Source(_))) && w.timing == "prev" {
            f.push(err("시점", format!("{}.timing", w.at), "원천의 직전 틱 전달은 아직 지원하지 않습니다", "원천에서 오는 연결은 timing 을 \"now\" 로 쓰세요"));
        }
        let (Some(src), Some(_)) = (src, shapes[dg]) else { ends.push(None); continue; };
        let dtile = m.groups[dg].tile;
        if src_over.is_some() && src_over != shapes[dg].map(|x| x.0) {
            f.push(err("모양", &w.at, "보내는 쪽과 받는 쪽이 다른 원천 위에 있습니다", "같은 원천 위의 무리끼리 잇으세요")); ends.push(None); continue;
        }
        let fan = match w.rule.as_str() {
            "neighbor" => {
                if src_unit != dtile {
                    f.push(err("결정 불가", &w.at, format!("이웃 규칙은 같은 격자 단위끼리만 정해집니다: 보내는 쪽 단위 {:?}, 받는 쪽 tile {:?}", src_unit, dtile), "두 무리의 tile 을 같게 하거나 gather 규칙을 쓰세요"));
                    ends.push(None); continue;
                }
                (2 * w.radius + 1) * (2 * w.radius + 1)
            }
            "gather" => {
                if dtile.0 % src_unit.0 != 0 || dtile.1 % src_unit.1 != 0 {
                    f.push(err("결정 불가", &w.at, format!("모으기는 받는 쪽 tile {:?} 이 보내는 쪽 단위 {:?} 의 배수여야 정해집니다", dtile, src_unit), "받는 쪽 tile 을 보내는 쪽 단위의 배수로 고치세요"));
                    ends.push(None); continue;
                }
                (dtile.0 / src_unit.0) * (dtile.1 / src_unit.1)
            }
            "broadcast" => {
                // 알리기: 상위(굵은) 무리 값 하나를 그 영역 안의 하위(잘게 나뉜) 칸 모두에게. 받는 칸마다 입력 하나.
                if matches!(src, Src::Source(_)) {
                    f.push(err("방향", format!("{}.from", w.at), "원천에서는 알리기를 정할 수 없습니다(원천은 가장 잘게 나뉜 단위)", "원천 값은 neighbor(radius 0) 로 받으세요"));
                    ends.push(None); continue;
                }
                let extra: Vec<&str> = w.keys.iter().map(String::as_str).filter(|k| matches!(*k, "radius" | "pad" | "names")).collect();
                if !extra.is_empty() {
                    f.push(err("결정 불가", &w.at, format!("알리기에 {extra:?} 가 있어 범위가 모호합니다"), "알리기는 덮는 영역 전체에 한 값을 줍니다. radius·pad·names 를 빼세요"));
                    ends.push(None); continue;
                }
                if let Err(e) = coarse_to_fine(src_unit, dtile, &w.at, "알리기", false) { f.push(e); ends.push(None); continue; }
                1
            }
            r => { f.push(err("규칙", format!("{}.rule", w.at), format!("연결 규칙 '{r}' 은 없습니다 (있는 규칙: neighbor, gather, broadcast, match)"), "neighbor, gather, broadcast, match 중 하나로 쓰세요")); ends.push(None); continue; }
        };
        fans[dg].insert(port.clone(), fan);
        ends.push(Some((src, Endpoint { group: dg, port })));
    }

    // 3. 덩어리 회로: 틀을 채우고 컴파일(무리마다)
    let mut programs: Vec<Option<(Program, String)>> = Vec::new();
    for (gi, g) in m.groups.iter().enumerate() {
        let Some(kind) = m.kinds.iter().find(|k| k.name == g.kind) else { programs.push(None); continue; };
        let at = kind.circuit.display().to_string();
        match expand(&kind.text, &fans[gi], &at) {
            Err(e) => { f.push(e); programs.push(None); }
            Ok(text) => match parse_hwt(&text) {
                Ok(h) => programs.push(Some((h.program, text))),
                Err(e) => { f.push(err("회로", &at, format!("덩어리 회로 '{}'({}) 컴파일 실패: {e}", g.kind, g.name), "덩어리 회로 글을 hw.js check 로 고치세요")); programs.push(None); }
            },
        }
    }

    // 3b. 이름 맞춤 펼치기: 요청한 두 무리에서 '출력 이름 == 입력 이름' 이 유일한 것만 잇는다.
    let mut matched: Vec<Matched> = Vec::new();
    let mut claimed: HashMap<(usize, String), String> = HashMap::new();
    for &(wi, sg, dg) in &matches {
        let w = &m.wires[wi];
        let (Some((sp, _)), Some((dp, _))) = (programs[sg].as_ref(), programs[dg].as_ref()) else { continue };
        let outs: Vec<&str> = sp.outputs.iter().map(|o| o.0.as_str()).collect();
        let ins: Vec<&hwcore::CellInfo> = dp.cells.iter().filter(|c| c.policy == 1).collect();
        let wanted: Vec<String> = match &w.names {
            Some(list) => {
                let mut dup = std::collections::BTreeSet::new();
                for n in list { if !dup.insert(n) { f.push(err("중복 연결", format!("{}.names", w.at), format!("요청한 이름 '{n}' 이 두 번 있습니다"), "names 에서 같은 이름을 하나만 두세요")); } }
                for n in list {
                    if !outs.contains(&n.as_str()) { f.push(err("누락 연결", format!("{}.names", w.at), format!("요청한 이름 '{n}' 이 보내는 무리 '{}' 의 출력에 없습니다 (있는 출력: {outs:?})", m.groups[sg].name), "names 를 출력 이름으로 고치세요")); }
                    if !ins.iter().any(|c| c.name == *n) { f.push(err("누락 연결", format!("{}.names", w.at), format!("요청한 이름 '{n}' 이 받는 무리 '{}' 의 입력에 없습니다 (있는 입력: {:?})", m.groups[dg].name, ins.iter().map(|c| c.name.as_str()).collect::<Vec<_>>()), "names 를 입력 이름으로 고치거나 덩어리 회로 입력 이름을 맞추세요")); }
                }
                list.iter().filter(|n| outs.contains(&n.as_str()) && ins.iter().any(|c| c.name == **n)).cloned().collect::<std::collections::BTreeSet<_>>().into_iter().collect()
            }
            None => outs.iter().filter(|o| ins.iter().any(|c| c.name == **o)).map(|o| o.to_string()).collect(),
        };
        if wanted.is_empty() {
            if w.names.is_none() { f.push(err("누락 연결", &w.at, format!("무리 '{}' 의 출력 {outs:?} 과 이름이 같은 '{}' 의 입력이 없습니다", m.groups[sg].name, m.groups[dg].name), "입력 이름을 출력 이름과 같게 하거나 이 규칙을 빼세요")); }
            continue;
        }
        let expl: Vec<(String, String)> = ends.iter().zip(&m.wires).filter_map(|(e, ew)| e.as_ref().filter(|(_, d)| d.group == dg).map(|(_, d)| (ew.at.clone(), d.port.clone()))).collect();
        for name in wanted {
            let at = format!("{}/{}", w.at, name);
            if let Some((eat, port)) = expl.iter().find(|(_, port)| port_index(&name, port).is_some()) {
                f.push(err("명시 연결과 충돌", &at, format!("입력 '{}.{name}' 은 명시 연결 {eat}(포트 '{port}')이 이미 잇습니다", m.groups[dg].name), "명시 연결을 빼거나 이름 맞춤의 names 에서 이 이름을 빼세요"));
                continue;
            }
            if let Some(prev) = claimed.insert((dg, name.clone()), at.clone()) {
                f.push(err("중복 연결", &at, format!("입력 '{}.{name}' 에 맞는 이름 맞춤이 둘입니다 (앞선 것 {prev})", m.groups[dg].name), "names 로 범위를 좁혀 이름 하나에 보내는 무리 하나만 남기세요"));
                continue;
            }
            // 자료형·범위: 보내는 출력의 정적 범위가 받는 입력 범위 안이어야 한다. 모르면 참고로 남기고 검증 실행에서 칸마다 본다.
            let ow = sp.outputs.iter().find(|o| o.0 == name).unwrap().1;
            let c = ins.iter().find(|c| c.name == name).unwrap();
            let range = wire_range(sp, ow);
            match range {
                Some((lo, hi, int)) => {
                    if lo < c.min || hi > c.max {
                        f.push(err("범위", &at, format!("출력 '{}.{name}' 범위 {lo}..{hi} 가 입력 '{}.{name}' 범위 {}..{} 를 넘습니다", m.groups[sg].name, m.groups[dg].name, c.min, c.max), "입력의 최소·최대를 넓히거나 보내는 쪽 출력 범위를 좁히세요"));
                        continue;
                    }
                    if c.grid == Some(1.0) && !int {
                        f.push(err("자료형", &at, format!("출력 '{}.{name}' 은 실수인데 입력 '{}.{name}' 은 정수입니다", m.groups[sg].name, m.groups[dg].name), "보내는 쪽에서 정수로 만들거나(비교·내림) 입력의 정수=참 을 빼세요"));
                        continue;
                    }
                }
                None => notes.push(Finding { severity: "참고", kind: "범위", at: at.clone(), message: format!("출력 '{}.{name}' 의 범위를 정적으로 알 수 없어 검증 실행에서 칸마다 확인합니다", m.groups[sg].name), fix: String::new() }),
            }
            let via = if m.groups[sg].tile == m.groups[dg].tile { "같은 자리" } else { "알리기" };
            matched.push(Matched { at: at.clone(), from: format!("{}.{name}", m.groups[sg].name), to: format!("{}.{name}", m.groups[dg].name), via, timing: w.timing.clone(), range });
            fans[dg].insert(name.clone(), 1);
            specs.push(Spec { at, rule: "match".into(), from: format!("{}.{name}", m.groups[sg].name), timing: w.timing.clone(), pad: 0.0 });
            ends.push(Some((Src::Group(sg, usize::MAX), Endpoint { group: dg, port: name })));
        }
    }

    // 4. 포트 이름·개수·범위 대조, 연결 선 만들기
    let mut wires: Vec<WirePlan> = Vec::new();
    let mut io_binds: Vec<Vec<Option<(usize, usize)>>> = programs.iter().map(|p| p.as_ref().map_or(vec![], |(p, _)| vec![None; p.cells.iter().filter(|c| c.policy == 1).count()])).collect();
    for (wi, end) in ends.iter().enumerate() {
        let w = &specs[wi];
        let Some((src, dst)) = end else { continue };
        let Some((prog, _)) = programs[dst.group].as_ref() else { continue };
        // 보내는 쪽 출력 이름
        let src = match src {
            Src::Group(g, _) => {
                let out = w.from.split_once('.').unwrap().1;
                let Some((sp, _)) = programs[*g].as_ref() else { continue };
                match sp.outputs.iter().position(|(n, _)| n == out) {
                    Some(o) => Src::Group(*g, o),
                    None => { f.push(err("포트", format!("{}.from", w.at), format!("덩어리 '{}' 에 출력 '{out}' 이 없습니다 (있는 출력: {:?})", m.groups[*g].name, sp.outputs.iter().map(|o| &o.0).collect::<Vec<_>>()), "from 의 출력 이름을 고치세요")); continue; }
                }
            }
            s => s.clone(),
        };
        let fan = fans[dst.group][&dst.port];
        let inputs: Vec<(usize, &hwcore::CellInfo)> = prog.cells.iter().filter(|c| c.policy == 1).enumerate().collect();
        // 이름 맞춤은 정확히 같은 이름 하나만, 명시 규칙은 포트 이름(P, P3, P[r,c])
        let hits: Vec<(usize, (usize, usize), &hwcore::CellInfo)> = inputs.iter().filter_map(|(io, c)| if w.rule == "match" { (c.name == dst.port).then_some((*io, (0, 0), *c)) } else { port_index(&c.name, &dst.port).map(|ix| (*io, ix, *c)) }).collect();
        if hits.is_empty() {
            f.push(err("포트", format!("{}.to", w.at), format!("덩어리 '{}' 에 포트 '{}' 입력이 없습니다 (예상 {fan}개, 실제 0개; 있는 입력: {:?})", m.groups[dst.group].name, dst.port, inputs.iter().map(|(_, c)| c.name.as_str()).collect::<Vec<_>>()), format!("덩어리 회로에 {0}0..{0}{1} 또는 입력묶음({0}, 1, {2}) 입력을 두거나 to 의 포트 이름을 고치세요", dst.port, fan - 1, fan)));
            continue;
        }
        let cols = hits.iter().map(|h| h.1 .1).max().unwrap() + 1;
        let mut lane_of = vec![usize::MAX; hits.len()];
        let mut bad = hits.len() != fan;
        let mut used = vec![false; fan];
        for (k, (_, (r, c), _)) in hits.iter().enumerate() {
            let lane = r * cols + c;
            if lane >= fan || used[lane] { bad = true; } else { used[lane] = true; lane_of[k] = lane; }
        }
        if bad {
            f.push(err("포트", format!("{}.to", w.at), format!("덩어리 '{}' 포트 '{}' 입력 수가 맞지 않습니다: 예상 {fan}개(규칙 {} 이 정함), 실제 {}개 {:?}", m.groups[dst.group].name, dst.port, w.rule, hits.len(), hits.iter().map(|h| h.2.name.as_str()).collect::<Vec<_>>()), "덩어리 회로의 입력 수를 규칙에 맞추거나 {{포트.count}} 틀을 쓰세요"));
            continue;
        }
        if let Some(io) = hits.iter().find(|h| io_binds[dst.group][h.0].is_some()).map(|h| h.2.name.clone()) {
            f.push(err("중복 연결", format!("{}.to", w.at), format!("입력 '{}.{io}' 에 연결이 둘입니다", m.groups[dst.group].name), "한 입력에는 연결 하나만 두세요"));
            continue;
        }
        // 범위·자료형: 원천 범위와 채움값이 받는 칸 범위 안인지
        let pad = w.pad as f32;
        for (_, _, c) in &hits {
            if let Src::Source(s) = src {
                let sr = &m.sources[s];
                if sr.min < c.min || sr.max > c.max {
                    f.push(err("범위", format!("{}.from", w.at), format!("원천 '{}' 값 범위 {}..{} 가 덩어리 '{}' 입력 '{}' 범위 {}..{} 를 넘습니다", sr.name, sr.min, sr.max, m.groups[dst.group].name, c.name, c.min, c.max), "원천 범위나 덩어리 입력의 최소·최대를 고치세요"));
                    break;
                }
            }
            if w.rule == "neighbor" && ((pad as f64) < c.min || (pad as f64) > c.max || (c.grid == Some(1.0) && pad.fract() != 0.0)) {
                f.push(err("범위", format!("{}.pad", w.at), format!("바깥 채움값 {pad} 이 입력 '{}' 범위 {}..{}(정수 {}) 에 맞지 않습니다", c.name, c.min, c.max, c.grid == Some(1.0)), "pad 를 입력 범위 안의 값으로 고치세요"));
                break;
            }
            if w.timing == "prev" && (((m.prev_value as f64) < c.min) || (m.prev_value as f64) > c.max) {
                f.push(err("초기화", format!("{mp}#reset.prev_value"), format!("판 시작 때 직전 틱 값 {} 이 입력 '{}' 범위 {}..{} 밖입니다", m.prev_value, c.name, c.min, c.max), "reset.prev_value 를 입력 범위 안으로 고치세요"));
                break;
            }
        }
        // 실제 선
        let (dnx, dny) = (shapes[dst.group].unwrap().1, shapes[dst.group].unwrap().2);
        let dtile = m.groups[dst.group].tile;
        let (lx, ly, unit) = match &src {
            Src::Source(s) => (m.sources[*s].w, m.sources[*s].h, (1, 1)),
            Src::Group(g, _) => (shapes[*g].unwrap().1, shapes[*g].unwrap().2, m.groups[*g].tile),
        };
        let mut lanes = Vec::with_capacity(dnx * dny * fan);
        for iy in 0..dny {
            for ix in 0..dnx {
                if w.rule == "neighbor" {
                    let r = m.wires[wi].radius as i64;
                    for dy in -r..=r { for dx in -r..=r {
                        let (x, y) = (ix as i64 + dx, iy as i64 + dy);
                        lanes.push(if x < 0 || y < 0 || x >= lx as i64 || y >= ly as i64 { PAD } else { (y as usize * lx + x as usize) as u32 });
                    }}
                } else if w.rule == "broadcast" || w.rule == "match" {
                    // 받는 칸의 왼쪽 위 원천 좌표를 덮는 보내는 쪽 복제본 하나
                    let (x, y) = (ix * dtile.0, iy * dtile.1);
                    lanes.push(((y / unit.1) * lx + x / unit.0) as u32);
                } else {
                    let (gx, gy) = (dtile.0 / unit.0, dtile.1 / unit.1);
                    for sy in 0..gy { for sx in 0..gx { lanes.push(((iy * gy + sy) * lx + ix * gx + sx) as u32); } }
                }
            }
        }
        let wp = wires.len();
        for (k, (io, _, _)) in hits.iter().enumerate() { io_binds[dst.group][*io] = Some((wp, lane_of[k])); }
        wires.push(WirePlan { at: w.at.clone(), rule: w.rule.clone(), src, prev: w.timing == "prev", dst: dst.group, port: dst.port.clone(), pad, fan, lanes });
    }
    // 연결 안 된 입력
    for (gi, binds) in io_binds.iter().enumerate() {
        let Some((prog, _)) = programs[gi].as_ref() else { continue };
        let names: Vec<&str> = prog.cells.iter().filter(|c| c.policy == 1).map(|c| c.name.as_str()).collect();
        let missing: Vec<&str> = binds.iter().enumerate().filter(|(_, b)| b.is_none()).map(|(io, _)| names[io]).collect();
        if !missing.is_empty() && f.iter().all(|x| x.kind != "포트") {
            f.push(err("누락 연결", format!("{mp}#groups.{}", m.groups[gi].name), format!("덩어리 '{}' 입력 {}개에 연결 규칙이 없습니다: {:?}", m.groups[gi].name, missing.len(), &missing[..missing.len().min(8)]), "wires 에 이 입력 포트로 가는 연결 규칙을 넣으세요"));
        }
    }

    // 5. 같은 틱 순환과 실행 단계
    let n = m.groups.len();
    let mut deps: Vec<Vec<usize>> = vec![vec![]; n];
    for w in &wires { if let (Src::Group(g, _), false) = (&w.src, w.prev) { deps[w.dst].push(*g); } }
    let mut stage = vec![usize::MAX; n];
    for _ in 0..=n {
        for g in 0..n {
            if stage[g] != usize::MAX { continue; }
            if deps[g].iter().all(|&d| stage[d] != usize::MAX) { stage[g] = deps[g].iter().map(|&d| stage[d] + 1).max().unwrap_or(0); }
        }
    }
    let cyc: Vec<&str> = (0..n).filter(|&g| stage[g] == usize::MAX).map(|g| m.groups[g].name.as_str()).collect();
    if !cyc.is_empty() {
        f.push(err("순환", format!("{mp}#wires"), format!("같은 틱(now) 연결이 고리를 이룹니다: {cyc:?}"), "고리 안 연결 하나의 timing 을 \"prev\"(직전 틱)로 바꾸세요"));
    }
    if wires.iter().any(|w| w.prev) {
        notes.push(Finding { severity: "참고", kind: "직전 틱", at: format!("{mp}#reset"), message: format!("직전 틱 연결은 판 시작 때 {} 을 받습니다. 덩어리 기억은 판마다 처음값으로 돌아갑니다", m.prev_value), fix: String::new() });
    }
    notes.push(Finding { severity: "참고", kind: "범위", at: format!("{mp}#wires"), message: "덩어리 출력 -> 입력 범위는 정적으로 다 알 수 없어 검증 실행에서 칸마다 확인합니다".into(), fix: String::new() });

    if !f.is_empty() { return Err(f); }
    let max_stage = stage.iter().copied().max().unwrap_or(0);
    let stages: Vec<Vec<usize>> = (0..=max_stage).map(|s| (0..n).filter(|&g| stage[g] == s).collect()).collect();
    // 시험 전용 고장 주입: HWROUTE_TEST_FAULT=lane 이면 첫 연결의 가운데 선을 오른쪽 이웃으로 바꾼다(검증이 잡는지 보려고).
    if std::env::var("HWROUTE_TEST_FAULT").as_deref() == Ok("lane") {
        if let Some(w) = wires.first_mut() { let c = w.fan / 2; for i in 0..w.lanes.len() / w.fan { w.lanes[i * w.fan + c] = w.lanes[i * w.fan + c + 1]; } }
        notes.push(Finding { severity: "경고", kind: "시험 고장", at: "HWROUTE_TEST_FAULT".into(), message: "시험용 고장 주입이 켜져 있습니다".into(), fix: String::new() });
    }
    let mut lane_hash = FNV0;
    // 위치 이름에서 모델 경로는 빼고(#뒤 wires[i] 만) 해시한다: 같은 모델은 어느 폴더에 있어도 같은 값.
    for w in &wires { lane_hash = fnv64(lane_hash, w.at.rsplit('#').next().unwrap_or("").as_bytes()); for &l in &w.lanes { lane_hash = fnv64(lane_hash, &l.to_le_bytes()); } }
    let connections = wires.iter().map(|w| w.lanes.len()).sum();
    let groups: Vec<GroupPlan> = m.groups.iter().enumerate().map(|(gi, g)| {
        let (s, nx, ny) = shapes[gi].unwrap();
        let (program, expanded) = programs[gi].clone().unwrap();
        GroupPlan { name: g.name.clone(), kind: g.kind.clone(), source: s, tile: g.tile, nx, ny, outputs: program.outputs.iter().map(|o| o.0.clone()).collect(), input_names: program.cells.iter().filter(|c| c.policy == 1).map(|c| c.name.clone()).collect(), program: std::sync::Mutex::new(program), io_bind: io_binds[gi].iter().map(|b| b.unwrap()).collect(), expanded, stage: stage[gi] }
    }).collect();
    let unit_group = (0..n).max_by_key(|&g| (groups[g].tile.0 * groups[g].tile.1, std::cmp::Reverse(g))).unwrap();
    Ok(Plan { structure_hash: m.structure_hash.clone(), sources: m.sources.iter().map(|s| (s.name.clone(), s.w, s.h)).collect(), groups, wires, stages, prev_value: m.prev_value, unit_group, connections, lane_hash: format!("{lane_hash:016x}"), notes, matched })
}
