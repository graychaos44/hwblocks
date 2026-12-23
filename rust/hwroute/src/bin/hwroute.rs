//! hwroute plan <모델.hwm.json> [--emit 임시폴더]   검사와 임시 계획(파일은 --emit 임시폴더에만 쓴다)
//! hwroute verify <모델.hwm.json> [--ticks N]       독립 기준 실행과 묶음·병렬 실행 비트 대조(쓰기 없음)
//! hwroute run <모델.hwm.json> --frames 파일 --starts 파일 [--workers N]   부착된 모델만 실행
use hwroute::{attached_ok, engine, finding_json, model, plan, reference};
use serde_json::{json, Value};
use std::path::Path;
use std::io::Write;

fn arg(args: &[String], k: &str) -> Option<String> { args.iter().position(|a| a == k).and_then(|i| args.get(i + 1).cloned()) }

fn load_plan(file: &str) -> Result<(model::Model, plan::Plan, f64, f64), Value> {
    let t0 = std::time::Instant::now();
    let m = model::load(Path::new(file)).map_err(|f| json!({"ok": false, "stage": "model", "findings": f.iter().map(finding_json).collect::<Vec<_>>()}))?;
    let t1 = t0.elapsed().as_secs_f64();
    let p = plan::build(&m).map_err(|f| json!({"ok": false, "stage": "plan", "findings": f.iter().map(finding_json).collect::<Vec<_>>()}))?;
    Ok((m, p, t1, t0.elapsed().as_secs_f64() - t1))
}

fn summary(p: &plan::Plan) -> Value {
    json!({
        "structure_hash": p.structure_hash, "lane_hash": p.lane_hash, "connections": p.connections,
        "groups": p.groups.iter().map(|g| json!({"name": g.name, "kind": g.kind, "count": g.count(), "grid": [g.nx, g.ny], "tile": [g.tile.0, g.tile.1], "stage": g.stage,
            "inputs": g.input_names.len(), "outputs": g.outputs})).collect::<Vec<_>>(),
        "wires": p.wires.iter().map(|w| json!({"at": w.at, "rule": w.rule, "to": format!("{}.{}", p.groups[w.dst].name, w.port), "fan": w.fan, "timing": if w.prev {"prev"} else {"now"}, "connections": w.lanes.len(), "pad_lanes": w.lanes.iter().filter(|&&l| l == plan::PAD).count()})).collect::<Vec<_>>(),
        "stages": p.stages.iter().map(|s| s.iter().map(|&g| p.groups[g].name.clone()).collect::<Vec<_>>()).collect::<Vec<_>>(),
        "unit_group": p.groups[p.unit_group].name,
        "matched": p.matched.iter().map(|x| json!({"at": x.at, "from": x.from, "to": x.to, "via": x.via, "timing": x.timing, "range": x.range.map(|(a, b, i)| json!({"min": a, "max": b, "integer": i}))})).collect::<Vec<_>>(),
        "notes": p.notes.iter().map(finding_json).collect::<Vec<_>>(),
    })
}

/// 결정적인 시험 화면: 원천 범위 안 정수, 0 이 많은 희소 값
fn probe_frames(m: &model::Model, ticks: usize) -> Vec<Vec<Vec<u8>>> {
    let mut x: u64 = 0x9e3779b97f4a7c15;
    (0..ticks).map(|_| m.sources.iter().map(|s| (0..s.w * s.h).map(|_| {
        x ^= x << 13; x ^= x >> 7; x ^= x << 17;
        let (lo, hi) = (s.min.max(0.0) as u64, s.max.min(255.0) as u64);
        if x % 8 == 0 { (lo + (x >> 8) % (hi - lo + 1)) as u8 } else { lo as u8 }
    }).collect()).collect()).collect()
}

/// 실행 값 기록(검사기 자리를 빌려 틱마다 모든 출력을 받는다. 대조는 하지 않는다)
struct Record<'a> { offset: &'a [usize], counts: Vec<usize>, per_tick: usize, vals: std::sync::Mutex<Vec<f32>> }
impl engine::Checker for Record<'_> {
    fn check(&self, t: usize, g: usize, o: usize, i: usize, v: f32) -> Option<String> {
        self.vals.lock().unwrap()[t * self.per_tick + self.offset[g] + o * self.counts[g] + i] = v;
        None
    }
}

struct RefCheck<'a> { outs: &'a reference::Outs }
impl engine::Checker for RefCheck<'_> {
    fn check(&self, t: usize, g: usize, o: usize, i: usize, v: f32) -> Option<String> {
        let want = self.outs[t][g][o][i];
        (want.to_bits() != v.to_bits()).then(|| format!("틱 {t} 무리 {g} 출력 {o} 복제본 {i}: 기준 {want} 실행 {v}"))
    }
}

fn bad_input(at: &str, message: String, fix: &str) -> Value {
    json!({"ok": false, "stage": "run", "decision": "입력 오류", "error": message.clone(),
           "findings": [{"severity": "오류", "kind": "입력", "at": at, "message": message, "fix": fix}]})
}

/// 부착 확인을 마친 모델 실행. 원천 입력·판 시작·작업자 수를 먼저 검사하고, 틀리면 원인과 위치를 돌려준다.
fn run_attached(m: &model::Model, p: &plan::Plan, args: &[String]) -> Value {
    let workers: usize = match arg(args, "--workers") {
        None => 1,
        Some(s) => match s.parse::<usize>() { Ok(w) if (1..=64).contains(&w) => w, _ => return bad_input("--workers", format!("작업자 수 '{s}' 는 1~64 의 정수여야 합니다"), "--workers 3 처럼 주세요") },
    };
    let Some(ff) = arg(args, "--frames") else { return bad_input("--frames", "원천 입력 파일(--frames)이 없습니다".into(), "--frames <틱마다 원천 바이트를 이어 붙인 파일> 을 주세요") };
    let data = match std::fs::read(&ff) { Ok(d) => d, Err(e) => return bad_input(&ff, format!("원천 입력 파일을 읽을 수 없습니다: {e}"), "경로를 확인하세요") };
    let per: usize = m.sources.iter().map(|s| s.w * s.h).sum();
    if per == 0 || data.is_empty() || data.len() % per != 0 {
        return bad_input(&ff, format!("원천 입력 크기 {} 바이트가 틱당 {per} 바이트의 배수가 아닙니다(또는 비었습니다)", data.len()), "원천 w*h 바이트를 틱마다 이어 붙이세요");
    }
    let t_n = data.len() / per;
    let offs: Vec<usize> = m.sources.iter().scan(0, |a, s| { let o = *a; *a += s.w * s.h; Some(o) }).collect();
    for t in 0..t_n {
        for (s, &o) in m.sources.iter().zip(&offs) {
            if let Some(i) = data[t * per + o..t * per + o + s.w * s.h].iter().position(|&v| (v as f64) < s.min || (v as f64) > s.max) {
                return bad_input(&format!("{ff}#틱{t}:{}:({},{})", s.name, i / s.w, i % s.w), format!("원천 {} 값 {} 이 범위 {}..{} 밖입니다", s.name, data[t * per + o + i], s.min, s.max), "모델 sources 의 min·max 와 원천 입력을 맞추세요");
            }
        }
    }
    let mut starts = vec![false; t_n];
    starts[0] = true;
    if let Some(sf) = arg(args, "--starts") {
        let text = match std::fs::read_to_string(&sf) { Ok(t) => t, Err(e) => return bad_input(&sf, format!("판 시작 파일을 읽을 수 없습니다: {e}"), "경로를 확인하세요") };
        for (k, tok) in text.split_whitespace().enumerate() {
            match tok.parse::<usize>() {
                Ok(i) if i < t_n => starts[i] = true,
                _ => return bad_input(&format!("{sf}#{}", k + 1), format!("판 시작 '{tok}' 이 0..{} 의 틱 번호가 아닙니다", t_n.saturating_sub(1)), "공백으로 나눈 틱 번호만 적으세요"),
            }
        }
    }
    let fr = |t: usize| m.sources.iter().zip(&offs).map(|(s, &o)| &data[t * per + o..t * per + o + s.w * s.h]).collect::<Vec<&[u8]>>();
    // --outputs: 틱마다 모든 무리 출력 값을 결과에 싣는다(예제의 틱별 대조용, 값 400만 개까지)
    let want = args.iter().any(|a| a == "--outputs");
    let mut offset = vec![];
    let mut per_tick = 0;
    for g in &p.groups { offset.push(per_tick); per_tick += g.outputs.len() * g.count(); }
    if want && per_tick * t_n > 4_000_000 {
        return bad_input("--outputs", format!("틱별 출력 값이 {}개로 한도 4000000 을 넘습니다", per_tick * t_n), "틱 수를 줄이거나 --outputs 를 빼세요");
    }
    let rec = Record { offset: &offset, counts: p.groups.iter().map(|g| g.count()).collect(), per_tick, vals: std::sync::Mutex::new(if want { vec![f32::NAN; per_tick * t_n] } else { vec![] }) };
    match engine::run(p, workers, t_n, &starts, &fr, if want { Some(&rec) } else { None }) {
        Err(e) => json!({"ok": false, "stage": "run", "error": e}),
        Ok(st) => {
            let mut out = json!({"ok": true, "stage": "run", "decision": "라우터 부착 실행", "ticks": t_n, "workers": workers, "connections": p.connections, "bits_hash": format!("{:016x}", st.hash[0]), "seconds": st.total});
            if want {
                let v = rec.vals.into_inner().unwrap();
                let ticks: Vec<Value> = (0..t_n).map(|t| {
                    let mut o = serde_json::Map::new();
                    for (gi, g) in p.groups.iter().enumerate() {
                        for (k, name) in g.outputs.iter().enumerate() {
                            let a = t * per_tick + offset[gi] + k * g.count();
                            o.insert(format!("{}.{name}", g.name), json!(v[a..a + g.count()]));
                        }
                    }
                    json!({"t": t, "start": starts[t], "values": o})
                }).collect();
                out["outputs"] = json!({"layout": "무리.출력 -> 복제본 순서(행 우선, grid 가로 x 세로)", "grids": p.groups.iter().map(|g| (g.name.clone(), json!([g.nx, g.ny]))).collect::<serde_json::Map<_, _>>(), "ticks": ticks});
            }
            out
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (cmd, file) = (args.first().map(String::as_str).unwrap_or(""), args.get(1).cloned().unwrap_or_default());
    let out = match cmd {
        "plan" => match load_plan(&file) {
            Err(e) => e,
            Ok((_, p, tl, tp)) => {
                let mut emitted = vec![];
                if let Some(dir) = arg(&args, "--emit") {
                    for g in &p.groups {
                        let f = Path::new(&dir).join(format!("{}.hwt", g.name));
                        // 임시 사본에만: 기존 build 의 run·verify 가 실제로 돌도록 입력 범위 안 시험 틱을 붙인다.
                        let prog = g.program();
                        let mut x: u64 = 0x2545f4914f6cdd1d ^ g.name.len() as u64;
                        let mut text = g.expanded.clone();
                        text.push_str("\n# hwroute 시험 틱(임시 사본에만 붙임)\n");
                        for _ in 0..16 {
                            let cells: Vec<String> = prog.cells.iter().filter(|c| c.policy == 1).map(|c| {
                                x ^= x << 13; x ^= x >> 7; x ^= x << 17;
                                let (lo, hi) = (c.min.max(-1e6), c.max.min(1e6));
                                let v = if c.grid == Some(1.0) { (lo.ceil() as i64 + (x % ((hi.floor() - lo.ceil()) as u64 + 1)) as i64) as f64 } else { lo + (hi - lo) * ((x >> 11) as f64 / (1u64 << 53) as f64) };
                                format!("{}: {}", serde_json::to_string(&c.name).unwrap(), v)
                            }).collect();
                            text.push_str(&format!("틱 {{{}}}\n", cells.join(", ")));
                        }
                        if let Err(e) = std::fs::OpenOptions::new().write(true).create_new(true).open(&f)
                            .and_then(|mut out| out.write_all(text.as_bytes()))
                        {
                            println!("{}", json!({"ok": false, "stage": "plan", "error": format!("임시 회로 저장 실패 {} ({e})", f.display())}));
                            std::process::exit(1);
                        }
                        emitted.push(json!({"group": g.name, "file": f}));
                    }
                }
                json!({"ok": true, "stage": "plan", "plan": summary(&p), "emitted": emitted, "time": {"load_s": tl, "plan_s": tp}})
            }
        },
        "verify" => match load_plan(&file) {
            Err(e) => e,
            Ok((m, p, _, _)) => {
                let ticks: usize = arg(&args, "--ticks").and_then(|s| s.parse().ok()).unwrap_or(24);
                let frames = probe_frames(&m, ticks);
                let starts: Vec<bool> = (0..ticks).map(|t| t == 0 || t == ticks / 2).collect();
                match reference::run(&m, &p, &frames, &starts) {
                    Err(e) => json!({"ok": false, "stage": "route-verify", "error": e}),
                    Ok(outs) => {
                        let chk = RefCheck { outs: &outs };
                        let fr = |t: usize| frames[t].iter().map(|v| v.as_slice()).collect::<Vec<&[u8]>>();
                        let mut runs = vec![]; let mut ok = true; let mut hash0 = None;
                        for w in [1usize, 2, 3] {
                            match engine::run(&p, w, ticks, &starts, &fr, Some(&chk)) {
                                Err(e) => { ok = false; runs.push(json!({"workers": w, "error": e})); }
                                Ok(st) => {
                                    let same = *hash0.get_or_insert(st.hash.clone()) == st.hash;
                                    ok &= st.mismatches == 0 && same;
                                    runs.push(json!({"workers": w, "mismatches": st.mismatches, "first": st.first.map(|x| x.1), "same_bits_as_1_worker": same}));
                                }
                            }
                        }
                        let values: usize = p.groups.iter().map(|g| g.count() * g.outputs.len()).sum::<usize>() * ticks;
                        json!({"ok": ok, "stage": "route-verify", "ticks": ticks, "resets": 2, "values_per_run": values, "runs": runs})
                    }
                }
            }
        },
        "run" => match load_plan(&file) {
            Err(e) => e,
            Ok((m, p, _, _)) => match attached_ok(Path::new(&file), &p) {
                Err(why) => json!({"ok": false, "stage": "run", "decision": "막음", "error": why}),
                Ok(_) => run_attached(&m, &p, &args),
            },
        },
        _ => json!({"ok": false, "error": "사용법: hwroute plan|verify|run <모델.hwm.json> ..."}),
    };
    let ok = out["ok"] == true;
    println!("{}", serde_json::to_string(&out).unwrap());
    std::process::exit(if ok { 0 } else { 1 });
}
