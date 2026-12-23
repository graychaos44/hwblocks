//! 통과 기준 측정기(시험용). 부착 기록이 맞는 모델만 받는다(hw.js build 를 통과한 계획).
//! routebench <모델> --frames F --starts S manual <proto 폴더>     수동 연결(proto 의 cell.hwt·region.hwt) 과 모든 틱 비트 대조
//! routebench <모델> --frames F --starts S truth                     독립 직접 계산과 대조(구역 크기는 계획에서 읽음)
//! routebench <모델> --frames F --starts S time <작업자> <반복>       반복마다 정답 확인, 계획·실행 시간 분리, 지연·메모리
//! routebench <모델> --frames F --starts S alternate <다른 모델>     두 모델을 한 프로세스에서 틱마다 번갈아 실행
use hwroute::engine::{self, Checker, Session, Shared};
use hwroute::{attached_ok, model, plan};
use hwcore::{parse_hwt, ProgramRunner};
use serde_json::json;
use std::path::Path;
use std::time::Instant;

fn arg(a: &[String], k: &str) -> Option<String> { a.iter().position(|x| x == k).and_then(|i| a.get(i + 1).cloned()) }
fn vm_hwm_kb() -> u64 {
    std::fs::read_to_string("/proc/self/status").ok().and_then(|s| s.lines().find(|l| l.starts_with("VmHWM:")).and_then(|l| l.split_whitespace().nth(1)?.parse().ok())).unwrap_or(0)
}

/// 독립 직접 계산: 칸 위협 = 3x3 안 탄, 지속 = 직전까지 연속 위협 틱 수, 구역 개수 = 직전 틱 위협 칸 수(구역 tile 은 인자)
struct Truth { threat: Vec<u8>, persist: Vec<u8>, count: Vec<u16>, nreg: usize, tile: (usize, usize) }
fn truth(masks: &[u8], starts: &[bool], tile: (usize, usize)) -> Truth {
    let t_n = starts.len();
    let (rx, ry) = (64 / tile.0, 64 / tile.1);
    let nreg = rx * ry;
    let mut tr = Truth { threat: vec![0; t_n * 4096], persist: vec![0; t_n * 4096], count: vec![0; t_n * nreg], nreg, tile };
    let (mut per, mut prev) = (vec![0u8; 4096], vec![0u8; 4096]);
    for t in 0..t_n {
        if starts[t] { per.fill(0); prev.fill(0); }
        let m = &masks[t * 4096..(t + 1) * 4096];
        for y in 0..64 { for x in 0..64 {
            let mut any = 0;
            for dy in -1i32..=1 { for dx in -1i32..=1 { let (xx, yy) = (x as i32 + dx, y as i32 + dy); if xx >= 0 && yy >= 0 && xx < 64 && yy < 64 && m[(yy * 64 + xx) as usize] != 0 { any = 1; } } }
            tr.threat[t * 4096 + y * 64 + x] = any;
        }}
        for r in 0..nreg {
            let (bx, by) = ((r % rx) * tile.0, (r / rx) * tile.1);
            let mut c = 0u16; for y in by..by + tile.1 { for x in bx..bx + tile.0 { c += prev[y * 64 + x] as u16; } }
            tr.count[t * nreg + r] = c;
        }
        tr.persist[t * 4096..(t + 1) * 4096].copy_from_slice(&per);
        for i in 0..4096 { let th = tr.threat[t * 4096 + i]; per[i] = if th == 1 { (per[i] + 1).min(255) } else { 0 }; }
        prev.copy_from_slice(&tr.threat[t * 4096..(t + 1) * 4096]);
    }
    tr
}

/// 계획의 무리·출력 이름을 기대값에 잇는다(이름으로 찾음).
struct Names { cell: usize, region: usize, threat: usize, persist: usize, count: usize }
fn names(p: &plan::Plan) -> Names {
    let g = |n: &str| p.groups.iter().position(|g| g.name == n).expect("무리 이름");
    let (cell, region) = (g("칸"), g("구역"));
    let o = |g: usize, n: &str| p.groups[g].outputs.iter().position(|x| x == n).expect("출력 이름");
    Names { cell, region, threat: o(cell, "위협"), persist: o(cell, "지속"), count: o(region, "개수") }
}

fn episode_of(starts: &[bool], t: usize) -> usize { starts[..=t].iter().filter(|&&s| s).count() }

struct TruthCheck<'a> { tr: &'a Truth, n: Names, starts: &'a [bool] }
impl Checker for TruthCheck<'_> {
    fn check(&self, t: usize, g: usize, o: usize, i: usize, v: f32) -> Option<String> {
        let want = if g == self.n.cell { if o == self.n.threat { self.tr.threat[t * 4096 + i] as f32 } else { self.tr.persist[t * 4096 + i] as f32 } } else { self.tr.count[t * self.tr.nreg + i] as f32 };
        let what = if g == self.n.cell { (if o == self.n.threat { "칸 위협" } else { "칸 지속" }, (i % 64, i / 64)) } else { ("구역 개수", (i % (64 / self.tr.tile.0), i / (64 / self.tr.tile.0))) };
        (want.to_bits() != v.to_bits()).then(|| format!("판 {} 틱 {t} {} 위치 {:?}: 기대 {want} 실제 {v}", episode_of(self.starts, t), what.0, what.1))
    }
}

/// 수동 연결 기준(proto 의 run_single 과 같은 배선: 손으로 짠 이웃 채우기와 구역 순서 배치)
struct Manual { threat: Vec<f32>, persist: Vec<f32>, count: Vec<f32> }
fn manual(dir: &str, masks: &[u8], starts: &[bool]) -> Manual {
    let load = |f: &str| parse_hwt(&std::fs::read_to_string(format!("{dir}/{f}")).unwrap()).unwrap().program;
    let (cell, region) = (load("cell.hwt"), load("region.hwt"));
    let order = |p: &hwcore::Program, pre: &str| -> Vec<usize> { p.cells.iter().filter(|c| c.policy == 1).map(|c| c.name.strip_prefix(pre).unwrap().parse().unwrap()).collect() };
    let (ci, ri) = (order(&cell, "n"), order(&region, "c"));
    let oi = |p: &hwcore::Program, n: &str| p.outputs.iter().position(|o| o.0 == n).unwrap();
    let (ot, op, oc) = (oi(&cell, "위협"), oi(&cell, "지속"), oi(&region, "개수"));
    let cell_xy = |i: usize| { let (r, k) = (i / 64, i % 64); ((r % 8) * 8 + k % 8, (r / 8) * 8 + k / 8) };
    let mut cells: Vec<_> = (0..4096).map(|_| ProgramRunner::new(&cell)).collect();
    let mut regs: Vec<_> = (0..64).map(|_| ProgramRunner::new(&region)).collect();
    let t_n = starts.len();
    let mut out = Manual { threat: vec![0.0; t_n * 4096], persist: vec![0.0; t_n * 4096], count: vec![0.0; t_n * 64] };
    let mut prev = vec![0f32; 4096];
    let (mut cin, mut rin) = (vec![0f32; 9], vec![0f32; 64]);
    for t in 0..t_n {
        if starts[t] { cells.iter_mut().for_each(|c| c.reset()); prev.fill(0.0); }
        let m = &masks[t * 4096..(t + 1) * 4096];
        for r in 0..64 { for (io, &k) in ri.iter().enumerate() { rin[io] = prev[r * 64 + k]; } regs[r].advance_f32(&rin).unwrap(); out.count[t * 64 + r] = regs[r].output(oc); }
        for i in 0..4096 {
            let (x, y) = cell_xy(i);
            for (io, &k) in ci.iter().enumerate() {
                let (xx, yy) = (x as i64 + k as i64 % 3 - 1, y as i64 + k as i64 / 3 - 1);
                cin[io] = if xx < 0 || yy < 0 || xx >= 64 || yy >= 64 { 0.0 } else { m[yy as usize * 64 + xx as usize] as f32 };
            }
            cells[i].advance_f32(&cin).unwrap();
            // 수동 배치(구역 순서) -> 화면 좌표 순서로 옮겨 적는다
            out.threat[t * 4096 + y * 64 + x] = cells[i].output(ot);
            out.persist[t * 4096 + y * 64 + x] = cells[i].output(op);
        }
        for i in 0..4096 { prev[i] = cells[i].output(ot); } // 수동 배치 번호 그대로(proto 와 같음)
    }
    out
}
struct ManualCheck<'a> { m: &'a Manual, n: Names, starts: &'a [bool] }
impl Checker for ManualCheck<'_> {
    fn check(&self, t: usize, g: usize, o: usize, i: usize, v: f32) -> Option<String> {
        // 라우터 칸 번호 = 화면 y*64+x, 구역 번호 = 구역 행*8+열 (수동 배치와 같은 구역 번호)
        let (want, what) = if g == self.n.cell { if o == self.n.threat { (self.m.threat[t * 4096 + i], "칸 위협") } else { (self.m.persist[t * 4096 + i], "칸 지속") } } else { (self.m.count[t * 64 + i], "구역 개수") };
        (want.to_bits() != v.to_bits()).then(|| format!("판 {} 틱 {t} {what} 번호 {i}: 수동 {want} 라우터 {v}", episode_of(self.starts, t)))
    }
}

fn pct(v: &mut Vec<f64>, q: f64) -> f64 { v.sort_by(|a, b| a.partial_cmp(b).unwrap()); v[((v.len() as f64 - 1.0) * q).round() as usize] }

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let file = a[0].clone();
    let base_kb = vm_hwm_kb();
    let t0 = Instant::now();
    let m = model::load(Path::new(&file)).unwrap_or_else(|f| panic!("모델: {:?}", f));
    let t_load = t0.elapsed().as_secs_f64();
    let p = plan::build(&m).unwrap_or_else(|f| panic!("계획: {:?}", f));
    let t_plan = t0.elapsed().as_secs_f64() - t_load;
    if let Err(why) = attached_ok(Path::new(&file), &p) { println!("{}", json!({"ok": false, "error": why})); std::process::exit(1); }
    let masks = std::fs::read(arg(&a, "--frames").unwrap()).unwrap();
    let t_n = masks.len() / 4096;
    let mut starts = vec![false; t_n]; starts[0] = true;
    for s in std::fs::read_to_string(arg(&a, "--starts").unwrap()).unwrap().split_whitespace() { starts[s.parse::<usize>().unwrap()] = true; }
    let fr = |t: usize| vec![&masks[t * 4096..(t + 1) * 4096]];
    let mode = a.iter().position(|x| x == "manual" || x == "truth" || x == "time" || x == "alternate").map(|i| (a[i].clone(), a.get(i + 1).cloned(), a.get(i + 2).cloned())).expect("모드");
    let region_tile = p.groups[names(&p).region].tile;
    let out = match mode.0.as_str() {
        "manual" => {
            let man = manual(&mode.1.unwrap(), &masks, &starts);
            let chk = ManualCheck { m: &man, n: names(&p), starts: &starts };
            let st = engine::run(&p, 1, t_n, &starts, &fr, Some(&chk)).unwrap();
            json!({"mode": "manual", "ticks": t_n, "episodes": starts.iter().filter(|&&s| s).count(), "values_compared": t_n * (4096 * 2 + 64), "mismatches": st.mismatches, "first": st.first.map(|x| x.1)})
        }
        "truth" => {
            let tr = truth(&masks, &starts, region_tile);
            let chk = TruthCheck { tr: &tr, n: names(&p), starts: &starts };
            let st = engine::run(&p, 1, t_n, &starts, &fr, Some(&chk)).unwrap();
            json!({"mode": "truth", "region_tile": [region_tile.0, region_tile.1], "regions": tr.nreg, "region_inputs": p.groups[names(&p).region].input_names.len(), "ticks": t_n, "values_compared": t_n * (4096 * 2 + tr.nreg), "mismatches": st.mismatches, "first": st.first.map(|x| x.1)})
        }
        "time" => {
            let workers: usize = mode.1.unwrap().parse().unwrap();
            let reps: usize = mode.2.unwrap().parse().unwrap();
            let tr = truth(&masks, &starts, region_tile);
            let chk = TruthCheck { tr: &tr, n: names(&p), starts: &starts };
            // 준비 조건: 가상머신이 코어를 켜도록 12초 부하
            std::thread::scope(|s| for _ in 0..6 { s.spawn(|| { let t = Instant::now(); let mut x = 0u64; while t.elapsed().as_secs_f64() < 12.0 { x = x.wrapping_mul(31).wrapping_add(1); } std::hint::black_box(x); }); });
            let online = std::fs::read_to_string("/sys/devices/system/cpu/online").unwrap_or_default().trim().to_string();
            let (mut totals, mut lat, mut computes, mut bad, mut hashes) = (vec![], vec![], vec![], 0, vec![]);
            for _ in 0..reps {
                let st = engine::run(&p, workers, t_n, &starts, &fr, Some(&chk)).unwrap();
                bad += st.mismatches; totals.push(st.total); computes.push(st.compute); lat.extend(st.ticks); hashes.push(st.hash[0]);
            }
            let same = hashes.windows(2).all(|w| w[0] == w[1]);
            json!({"mode": "time", "workers": workers, "reps": reps, "ticks": t_n, "cpu_online": online, "all_reps_correct": bad == 0, "mismatches": bad, "same_bits_every_rep": same, "bits_hash": format!("{:016x}", hashes[0]),
                "plan_s": {"load": t_load, "plan": t_plan}, "run_total_s": {"median": pct(&mut totals.clone(), 0.5), "min": pct(&mut totals.clone(), 0.0), "max": pct(&mut totals, 1.0)},
                "compute_s_median": pct(&mut computes, 0.5), "tick_us": {"median": pct(&mut lat.clone(), 0.5) * 1e6, "p95": pct(&mut lat, 0.95) * 1e6},
                "mem_kb": {"vm_hwm": vm_hwm_kb(), "before_load": base_kb}})
        }
        "alternate" => {
            // 두 모델: 같은 프로세스, 같은 틱 흐름을 틱마다 번갈아. 각자 상태·버퍼를 가진다.
            let file2 = mode.1.unwrap();
            let m2 = model::load(Path::new(&file2)).unwrap();
            let p2 = plan::build(&m2).unwrap();
            attached_ok(Path::new(&file2), &p2).unwrap();
            let (tr1, tr2) = (truth(&masks, &starts, region_tile), truth(&masks, &starts, p2.groups[names(&p2).region].tile));
            let (c1, c2) = (TruthCheck { tr: &tr1, n: names(&p), starts: &starts }, TruthCheck { tr: &tr2, n: names(&p2), starts: &starts });
            let solo1 = engine::run(&p, 1, t_n, &starts, &fr, None).unwrap().hash[0];
            let solo2 = engine::run(&p2, 1, t_n, &starts, &fr, None).unwrap().hash[0];
            let (sh1, sh2) = (Shared::new(&p), Shared::new(&p2));
            let full = |p: &plan::Plan| (0, p.groups[p.unit_group].count());
            let (mut s1, mut s2) = (Session::new(&p, full(&p)), Session::new(&p2, full(&p2)));
            let (mut bad1, mut bad2, mut first) = (0, 0, None::<String>);
            let mut h1: Vec<(usize, usize, u64)> = vec![]; let mut h2 = vec![];
            for (s, h) in [(&s1, &mut h1), (&s2, &mut h2)] { for (g, gr) in s.groups.iter().enumerate() { for &i in &gr.members { h.push((g, i, model::FNV0)); } } }
            for t in 0..t_n {
                let f = fr(t);
                for (k, (ses, sh, chk, bad, h)) in [(&mut s1, &sh1, &c1, &mut bad1, &mut h1), (&mut s2, &sh2, &c2, &mut bad2, &mut h2)].into_iter().enumerate() {
                    if starts[t] { ses.reset(); }
                    for st in 0..ses.plan.stages.len() { ses.stage(st, t, starts[t], &f, sh).unwrap(); }
                    let mut hi = 0;
                    for (g, gr) in ses.groups.iter().enumerate() {
                        for o in 0..ses.plan.groups[g].outputs.len() {
                            let out = gr.batch.output_row(o);
                            for (j, &i) in gr.members.iter().enumerate() {
                                h[hi + j].2 = model::fnv64(h[hi + j].2, &out[j].to_bits().to_le_bytes());
                                if let Some(d) = chk.check(t, g, o, i, out[j]) { *bad += 1; if first.is_none() { first = Some(format!("모델 {} {d}", k + 1)); } }
                            }
                        }
                        hi += gr.members.len();
                    }
                }
            }
            let fold = |mut v: Vec<(usize, usize, u64)>| { v.sort(); v.iter().fold(model::FNV0, |h, &(g, i, x)| model::fnv64(model::fnv64(model::fnv64(h, &g.to_le_bytes()), &i.to_le_bytes()), &x.to_le_bytes())) };
            let (a1, a2) = (fold(h1), fold(h2));
            json!({"mode": "alternate", "ticks": t_n, "model1": {"file": file, "mismatches": bad1, "same_bits_as_solo": a1 == solo1}, "model2": {"file": file2, "mismatches": bad2, "same_bits_as_solo": a2 == solo2}, "first": first})
        }
        _ => unreachable!(),
    };
    println!("{}", serde_json::to_string(&out).unwrap());
}
