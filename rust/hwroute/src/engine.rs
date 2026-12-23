//! 확정된 계획으로 실행한다. 틱마다 연결을 다시 만들지 않는다.
//! 작업자마다 Session(자기 구간의 복제본 상태)을 갖고, 무리 출력은 공유 버퍼(직전/이번 틱 두 벌)로 주고받는다.
use crate::batch::Batch;
use crate::plan::{Plan, Src, PAD};
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::Barrier;
use std::time::Instant;

/// 무리 출력 공유 버퍼: [무리][출력][틱 홀짝][복제본]
pub struct Shared { pub bufs: Vec<Vec<[Vec<AtomicU32>; 2]>> }
impl Shared {
    pub fn new(plan: &Plan) -> Shared {
        let mk = |n: usize| (0..n).map(|_| AtomicU32::new(0)).collect::<Vec<_>>();
        Shared { bufs: plan.groups.iter().map(|g| g.outputs.iter().map(|_| [mk(g.count()), mk(g.count())]).collect()).collect() }
    }
    pub fn get(&self, g: usize, o: usize, parity: usize, i: usize) -> f32 { f32::from_bits(self.bufs[g][o][parity][i].load(Relaxed)) }
}

/// 작업자 구간: 나눔 단위(가장 큰 tile 무리의 칸) 번호 범위 [u0, u1)
pub fn owner_ranges(plan: &Plan, workers: usize) -> Vec<(usize, usize)> {
    let units = plan.groups[plan.unit_group].count();
    (0..workers).map(|w| (w * units / workers, (w + 1) * units / workers)).collect()
}
fn unit_of(plan: &Plan, g: usize, i: usize) -> usize {
    let (gp, up) = (&plan.groups[g], &plan.groups[plan.unit_group]);
    let (ax, ay) = ((i % gp.nx) * gp.tile.0, (i / gp.nx) * gp.tile.1);
    (ay / up.tile.1) * up.nx + ax / up.tile.0
}

pub struct GroupRun {
    pub batch: Batch,
    /// 이 작업자가 맡은 복제본의 전체 번호
    pub members: Vec<usize>,
    /// io 마다 복제본마다 보내는 쪽 평면 번호(PAD = 바깥)
    fill: Vec<Vec<u32>>,
}

pub struct Session<'p> {
    pub plan: &'p Plan,
    pub groups: Vec<GroupRun>,
}

impl<'p> Session<'p> {
    pub fn new(plan: &'p Plan, range: (usize, usize)) -> Session<'p> {
        let groups = plan.groups.iter().enumerate().map(|(g, gp)| {
            let members: Vec<usize> = (0..gp.count()).filter(|&i| { let u = unit_of(plan, g, i); u >= range.0 && u < range.1 }).collect();
            let fill = gp.io_bind.iter().map(|&(w, lane)| {
                let wp = &plan.wires[w];
                members.iter().map(|&i| wp.lanes[i * wp.fan + lane]).collect()
            }).collect();
            GroupRun { batch: Batch::new(gp.program(), members.len()), members, fill }
        }).collect();
        Session { plan, groups }
    }

    pub fn reset(&mut self) { for g in &mut self.groups { g.batch.reset_all(); } }

    /// 한 단계 실행. frames[s] = 원천 s 의 이번 틱 값(바이트). 판 시작 틱이면 reset 을 먼저 부른다.
    pub fn stage(&mut self, s: usize, t: usize, episode_start: bool, frames: &[&[u8]], sh: &Shared) -> Result<(), String> {
        let plan = self.plan;
        let (cur, prv) = (t % 2, (t + 1) % 2);
        for &g in &plan.stages[s] {
            let gr = &mut self.groups[g];
            let n = gr.members.len();
            if n == 0 { continue; }
            for (io, &(w, _)) in plan.groups[g].io_bind.iter().enumerate() {
                let wp = &plan.wires[w];
                let fill = &gr.fill[io];
                let row = gr.batch.input_row(io);
                match wp.src {
                    Src::Source(src) => { let fr = frames[src]; for j in 0..n { let k = fill[j]; row[j] = if k == PAD { wp.pad } else { fr[k as usize] as f32 }; } }
                    Src::Group(sg, so) => {
                        if wp.prev && episode_start { for j in 0..n { row[j] = if fill[j] == PAD { wp.pad } else { plan.prev_value }; } }
                        else {
                            let buf = &sh.bufs[sg][so][if wp.prev { prv } else { cur }];
                            for j in 0..n { let k = fill[j]; row[j] = if k == PAD { wp.pad } else { f32::from_bits(buf[k as usize].load(Relaxed)) }; }
                        }
                    }
                }
            }
            gr.batch.step().map_err(|e| format!("무리 '{}' 실행 오류(틱 {t}): {e}", plan.groups[g].name))?;
            for o in 0..plan.groups[g].outputs.len() {
                let out = gr.batch.output_row(o);
                let buf = &sh.bufs[g][o][cur];
                for (j, &i) in gr.members.iter().enumerate() { buf[i].store(out[j].to_bits(), Relaxed); }
            }
        }
        Ok(())
    }
}

/// 검사기: 작업자가 자기 구간 출력을 틱마다 넘긴다. 처음 다른 곳을 돌려준다.
pub trait Checker: Sync {
    fn check(&self, t: usize, g: usize, o: usize, i: usize, v: f32) -> Option<String>;
}

pub struct RunStats { pub total: f64, pub ticks: Vec<f64>, pub compute: f64, pub mismatches: usize, pub first: Option<(usize, String)>, pub hash: Vec<u64> }

/// 작업자 여럿으로 전체 틱 실행. tick_frames(t) 는 원천별 바이트 줄.
pub fn run<'a>(plan: &Plan, workers: usize, t_n: usize, starts: &[bool], tick_frames: &(dyn Fn(usize) -> Vec<&'a [u8]> + Sync), checker: Option<&dyn Checker>) -> Result<RunStats, String> {
    let sh = Shared::new(plan);
    let barrier = Barrier::new(workers);
    let ranges = owner_ranges(plan, workers);
    let t0 = Instant::now();
    let results: Vec<Result<(Vec<f64>, f64, usize, Option<(usize, String)>, Vec<(usize, usize, u64)>), String>> = std::thread::scope(|s| {
        let hs: Vec<_> = ranges.iter().enumerate().map(|(wi, &r)| {
            let (sh, barrier, plan) = (&sh, &barrier, plan);
            s.spawn(move || {
                let mut ses = Session::new(plan, r);
                let (mut lat, mut compute, mut bad, mut first) = (Vec::with_capacity(if wi == 0 { t_n } else { 0 }), 0.0, 0usize, None);
                // 무리·출력·복제본별 비트 해시(작업자 수와 상관없이 같은 값이어야 한다)
                let mut hashes: Vec<(usize, usize, u64)> = Vec::new();
                for (g, gr) in ses.groups.iter().enumerate() { for &i in &gr.members { hashes.push((g, i, crate::model::FNV0)); } }
                let mut err = None;
                let mut tick_start = Instant::now();
                for t in 0..t_n {
                    let frames = tick_frames(t);
                    if starts[t] { ses.reset(); }
                    let c0 = Instant::now();
                    for st in 0..plan.stages.len() {
                        if let Err(e) = ses.stage(st, t, starts[t], &frames, sh) { err = Some(e); }
                        if workers > 1 { barrier.wait(); }
                    }
                    compute += c0.elapsed().as_secs_f64();
                    if wi == 0 { let now = Instant::now(); lat.push((now - tick_start).as_secs_f64()); tick_start = now; }
                    if err.is_some() { continue; } // 다른 작업자와 장벽 수를 맞추기 위해 끝까지 돈다
                    let mut h = 0;
                    for (g, gr) in ses.groups.iter().enumerate() {
                        for o in 0..plan.groups[g].outputs.len() {
                            let out = gr.batch.output_row(o);
                            for (j, &i) in gr.members.iter().enumerate() {
                                let hh = &mut hashes[h + j].2;
                                *hh = crate::model::fnv64(*hh, &out[j].to_bits().to_le_bytes());
                                if let Some(c) = checker { if let Some(d) = c.check(t, g, o, i, out[j]) { bad += 1; if first.as_ref().map_or(true, |(ft, _): &(usize, String)| t < *ft) { first = Some((t, d)); } } }
                            }
                        }
                        h += gr.members.len();
                    }
                    if wi == 0 { tick_start = Instant::now(); }
                }
                match err { Some(e) => Err(e), None => Ok((lat, compute, bad, first, hashes)) }
            })
        }).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let total = t0.elapsed().as_secs_f64();
    let mut st = RunStats { total, ticks: vec![], compute: 0.0, mismatches: 0, first: None, hash: vec![] };
    let mut all: Vec<(usize, usize, u64)> = Vec::new();
    for (wi, r) in results.into_iter().enumerate() {
        let (lat, c, b, f, h) = r?;
        if wi == 0 { st.ticks = lat; }
        st.compute = st.compute.max(c);
        st.mismatches += b;
        if let Some((t, d)) = f { if st.first.as_ref().map_or(true, |(ft, _)| t < *ft) { st.first = Some((t, d)); } }
        all.extend(h);
    }
    all.sort();
    st.hash = vec![all.iter().fold(crate::model::FNV0, |h, &(g, i, x)| crate::model::fnv64(crate::model::fnv64(crate::model::fnv64(h, &g.to_le_bytes()), &i.to_le_bytes()), &x.to_le_bytes()))];
    Ok(st)
}
