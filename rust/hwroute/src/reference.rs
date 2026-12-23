//! 독립 기준 실행: 계획의 선 목록을 쓰지 않고 모델의 연결 규칙을 좌표로 다시 풀어, 덩어리마다 기존 ProgramRunner 로 돌린다.
//! 부착 전 검증에서 묶음·병렬 실행기와 비트 대조한다.
use crate::model::Model;
use crate::plan::{port_index, Plan};
use hwcore::ProgramRunner;

/// outputs[t][g][o][i]
pub type Outs = Vec<Vec<Vec<Vec<f32>>>>;

pub fn run(m: &Model, plan: &Plan, frames: &[Vec<Vec<u8>>], starts: &[bool]) -> Result<Outs, String> {
    let gi = |name: &str| plan.groups.iter().position(|g| g.name == name);
    let si = |name: &str| m.sources.iter().position(|s| s.name == name);
    let progs: Vec<hwcore::Program> = plan.groups.iter().map(|g| g.program()).collect();
    let mut runners: Vec<Vec<ProgramRunner<&hwcore::Program>>> = plan.groups.iter().zip(&progs).map(|(g, p)| (0..g.count()).map(|_| ProgramRunner::new(p)).collect()).collect();
    let mut hist: Outs = Vec::new();
    for t in 0..starts.len() {
        if starts[t] { for rs in &mut runners { for r in rs { r.reset(); } } }
        let mut now: Vec<Option<Vec<Vec<f32>>>> = vec![None; plan.groups.len()];
        // 같은 틱 의존이 풀린 무리부터 계산한다(계획의 단계표를 쓰지 않음).
        for _ in 0..plan.groups.len() {
            for g in 0..plan.groups.len() {
                if now[g].is_some() { continue; }
                let gp = &plan.groups[g];
                let wires: Vec<&crate::model::Wire> = m.wires.iter().filter(|w| w.rule != "match" && w.to.split_once('.').map(|x| x.0) == Some(gp.name.as_str())).collect();
                // 이름 맞춤: to 가 이 무리 이름인 규칙(보내는 무리 이름만 적힘)
                let mwires: Vec<&crate::model::Wire> = m.wires.iter().filter(|w| w.rule == "match" && w.to == gp.name).collect();
                let src_group = |w: &crate::model::Wire| -> Option<usize> { if w.rule == "match" { gi(&w.from) } else { w.from.split_once('.').and_then(|x| gi(x.0)) } };
                let ready = wires.iter().chain(mwires.iter()).all(|w| w.timing == "prev" || si(&w.from).is_some() || src_group(w).map_or(false, |g| now[g].is_some()));
                if !ready { continue; }
                let names: Vec<String> = gp.input_names.clone();
                let mut outs = vec![vec![0f32; gp.count()]; gp.outputs.len()];
                for i in 0..gp.count() {
                    let (ix, iy) = (i % gp.nx, i / gp.nx);
                    let (ax, ay) = (ix * gp.tile.0, iy * gp.tile.1); // 이 복제본이 덮는 원천 영역의 왼쪽 위
                    let mut inp = vec![0f32; names.len()];
                    for (io, name) in names.iter().enumerate() {
                        // 명시 규칙(포트 이름) 먼저, 없으면 이름 맞춤(보내는 무리에 같은 이름의 출력이 있고 names 범위 안)
                        let (w, (r, c), from_out): (&crate::model::Wire, (usize, usize), Option<String>) =
                            if let Some(w) = wires.iter().find(|w| port_index(name, w.to.split_once('.').unwrap().1).is_some()) {
                                (*w, port_index(name, w.to.split_once('.').unwrap().1).unwrap(), None)
                            } else if let Some(w) = mwires.iter().find(|w| gi(&w.from).map_or(false, |g| plan.groups[g].outputs.iter().any(|o| o == name)) && w.names.as_ref().map_or(true, |l| l.contains(name))) {
                                (*w, (0, 0), Some(format!("{}.{}", w.from, name)))
                            } else { return Err(format!("기준 실행: 입력 {name} 연결 없음")); };
                        let from = from_out.unwrap_or_else(|| w.from.clone());
                        // 원천 영역 좌표계에서 보내는 쪽 단위와 값 읽기
                        let (unit, read): ((usize, usize), Box<dyn Fn(usize, usize) -> f32>) = if let Some(s) = si(&from) {
                            let fr = &frames[t][s]; let wd = m.sources[s].w;
                            ((1, 1), Box::new(move |x, y| fr[y * wd + x] as f32))
                        } else {
                            let (sgn, so) = from.split_once('.').unwrap();
                            let sg = gi(sgn).unwrap(); let sp = &plan.groups[sg]; let o = sp.outputs.iter().position(|x| x == so).unwrap();
                            let src: Vec<f32> = if w.timing == "prev" { if starts[t] { vec![m.prev_value; sp.count()] } else { hist[t - 1][sg][o].clone() } } else { now[sg].as_ref().unwrap()[o].clone() };
                            let nx = sp.nx; let tl = sp.tile;
                            (tl, Box::new(move |x, y| src[(y / tl.1) * nx + x / tl.0]))
                        };
                        let (sw, sh) = (m.sources[gp.source].w, m.sources[gp.source].h);
                        inp[io] = if w.rule == "broadcast" || w.rule == "match" {
                            // 알리기·이름 맞춤: 이 복제본 영역의 왼쪽 위 좌표를 덮는 보내는 쪽 값 하나
                            read(ax, ay)
                        } else if w.rule == "neighbor" {
                            let d = 2 * w.radius + 1;
                            // 이름의 번호를 이웃 칸 순서(위에서 아래, 왼쪽에서 오른쪽)로 푼다. P[r,c] 는 d 열 격자
                            let k = r * d + c;
                            let (dx, dy) = (k % d, k / d);
                            let x = ax as i64 + (dx as i64 - w.radius as i64) * unit.0 as i64;
                            let y = ay as i64 + (dy as i64 - w.radius as i64) * unit.1 as i64;
                            if x < 0 || y < 0 || x >= sw as i64 || y >= sh as i64 { w.pad as f32 } else { read(x as usize, y as usize) }
                        } else {
                            // 모으기: 받는 쪽 영역 안에 왼쪽 위가 있는 보내는 쪽 단위들을 위->아래, 왼->오 순서로 센다
                            let k = r * (gp.tile.0 / unit.0) + c;
                            let mut cnt = 0; let mut val = None;
                            let mut y = ay; while y < ay + gp.tile.1 { let mut x = ax; while x < ax + gp.tile.0 { if cnt == k { val = Some(read(x, y)); } cnt += 1; x += unit.0; } y += unit.1; }
                            val.ok_or(format!("기준 실행: 모으기 번호 {k} 가 영역 밖"))?
                        };
                    }
                    runners[g][i].advance_f32(&inp).map_err(|e| format!("기준 실행: 무리 {} 복제본 {i} 틱 {t}: {e}", gp.name))?;
                    for o in 0..gp.outputs.len() { outs[o][i] = runners[g][i].output(o); }
                }
                now[g] = Some(outs);
            }
        }
        hist.push(now.into_iter().map(|x| x.ok_or("기준 실행: 같은 틱 순환")).collect::<Result<_, _>>()?);
    }
    Ok(hist)
}
