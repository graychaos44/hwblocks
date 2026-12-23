//! hwtrain (12-18): py/hwblocks_train.py 를 러스트로 옮긴 학습기. 파이썬·node 없는 기기(폰)에서 혼자 돈다.
//! 자료 = py/hwblocks_train.py --export-bin 으로 만든 .hwtr 파일. 결과 = .hwt 회로 + .metrics.json + .test_inputs.json + .ref.json
//!   hwtrain 자료.hwtr 모델.hwt [--task cls|reg] [--hidden 16,8] [--history K] [--outside clip|error]
//!          [--range lo,hi] [--epochs 400] [--lr 0.003] [--wd 0.001] [--batch 64] [--seed 7] [--classes a,b,c] [--id 이름]
//! 계산은 f64, 난수는 자체 생성기라 numpy 판과 값이 똑같지는 않다(같은 방식, 다른 난수).
use std::fs;
use std::time::Instant;

struct Rng(u64);
impl Rng {
    fn u(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9E3779B97F4A7C15); let mut z = self.0; z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9); z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB); z ^ (z >> 31) }
    fn f(&mut self) -> f64 { (self.u() >> 11) as f64 / (1u64 << 53) as f64 }
    fn normal(&mut self) -> f64 { let a = self.f().max(1e-300); let b = self.f(); (-2.0 * a.ln()).sqrt() * (2.0 * std::f64::consts::PI * b).cos() }
    fn perm(&mut self, n: usize) -> Vec<usize> { let mut v: Vec<usize> = (0..n).collect(); for i in (1..n).rev() { let j = (self.u() % (i as u64 + 1)) as usize; v.swap(i, j); } v }
}

struct Layer { w: Vec<f64>, b: Vec<f64>, i: usize, o: usize }

fn forward(ls: &[Layer], x: &[f64]) -> Vec<Vec<f64>> {
    let mut acts = vec![x.to_vec()];
    for (li, l) in ls.iter().enumerate() {
        let a = acts.last().unwrap();
        let mut z = l.b.clone();
        for j in 0..l.o { let row = &l.w[j * l.i..(j + 1) * l.i]; let mut s = 0.0; for k in 0..l.i { s += row[k] * a[k]; } z[j] += s; }
        if li + 1 < ls.len() { for v in z.iter_mut() { if *v < 0.0 { *v = 0.0; } } }
        acts.push(z);
    }
    acts
}

fn num(v: f64) -> String {
    let f = v as f32;
    if f == 0.0 { return "0".into(); }
    let s = if f.abs() < 1e-4 || f.abs() >= 1e7 { format!("{:e}", f) } else { format!("{}", f) };
    s
}

fn esc(s: &str) -> String { s.replace('\\', "\\\\").replace('"', "\\\"") }

fn arg<'a>(a: &'a [String], k: &str) -> Option<&'a str> { a.iter().position(|x| x == k).and_then(|i| a.get(i + 1)).map(|s| s.as_str()) }

fn rd_u32(b: &[u8], o: &mut usize) -> usize { let v = u32::from_le_bytes(b[*o..*o + 4].try_into().unwrap()); *o += 4; v as usize }

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 3 || a[1].starts_with('-') { eprintln!("hwtrain 자료.hwtr 모델.hwt [--task cls|reg] [--hidden 16,8] [--history K] [--outside clip|error] [--range lo,hi] [--epochs N] [--seed N] [--classes a,b] [--id 이름]"); std::process::exit(2); }
    let (data, out) = (&a[1], &a[2]);
    let task = arg(&a, "--task").unwrap_or("cls");
    let hidden: Vec<usize> = arg(&a, "--hidden").unwrap_or("16").split(',').map(|s| s.trim().parse().unwrap()).filter(|&h| h > 0).collect();
    let hist: usize = arg(&a, "--history").unwrap_or("0").parse().unwrap();
    let outside = arg(&a, "--outside").unwrap_or("clip");
    let epochs: usize = arg(&a, "--epochs").unwrap_or("400").parse().unwrap();
    let lr: f64 = arg(&a, "--lr").unwrap_or("0.003").parse().unwrap();
    let wd: f64 = arg(&a, "--wd").unwrap_or("0.001").parse().unwrap();
    let batch: usize = arg(&a, "--batch").unwrap_or("64").parse().unwrap();
    let seed: u64 = arg(&a, "--seed").unwrap_or("7").parse().unwrap();

    // 자료 읽기: "HWTR1\0\0\0" n d ycols ncls | X f32[n*d] | y f32[n*ycols] | split u8[n] (0 학습 1 검증 2 시험) | ep i32[n]
    let b = fs::read(data).expect("자료 파일을 못 읽음");
    assert!(&b[..5] == b"HWTR1", "hwtr 자료가 아님 (py/hwblocks_train.py --export-bin 으로 만든다)");
    let mut o = 8; let n = rd_u32(&b, &mut o); let d = rd_u32(&b, &mut o); let yc = rd_u32(&b, &mut o); let ncls = rd_u32(&b, &mut o);
    let mut fl = |cnt: usize| -> Vec<f64> { let v = (0..cnt).map(|i| f32::from_le_bytes(b[o + 4 * i..o + 4 * i + 4].try_into().unwrap()) as f64).collect(); o += 4 * cnt; v };
    let x_raw = fl(n * d); let y = fl(n * yc);
    let split: Vec<u8> = b[o..o + n].to_vec(); o += n;
    let ep: Vec<i32> = (0..n).map(|i| i32::from_le_bytes(b[o + 4 * i..o + 4 * i + 4].try_into().unwrap())).collect();
    let cls = task == "cls";
    let k = if cls { ncls } else { yc };
    let classes: Vec<String> = match arg(&a, "--classes") { Some(c) => c.split(',').map(String::from).collect(), None => (0..k).map(|c| c.to_string()).collect() };

    // 범위·자르기·평균
    let (mut lo, mut hi) = (vec![f64::INFINITY; d], vec![f64::NEG_INFINITY; d]);
    if let Some(r) = arg(&a, "--range") { let r: Vec<f64> = r.split(',').map(|s| s.parse().unwrap()).collect(); lo = vec![r[0]; d]; hi = vec![r[1]; d]; } else {
        for i in 0..n { for j in 0..d { let v = x_raw[i * d + j]; lo[j] = lo[j].min(v); hi[j] = hi[j].max(v); } } }
    for j in 0..d { lo[j] = lo[j] as f32 as f64; hi[j] = hi[j] as f32 as f64; }
    let x: Vec<f64> = (0..n * d).map(|t| x_raw[t].clamp(lo[t % d], hi[t % d])).collect();
    let tr: Vec<usize> = (0..n).filter(|&i| split[i] == 0).collect(); let va: Vec<usize> = (0..n).filter(|&i| split[i] == 1).collect(); let te: Vec<usize> = (0..n).filter(|&i| split[i] == 2).collect();
    let mut mu1 = vec![0.0; d]; for &i in &tr { for j in 0..d { mu1[j] += x[i * d + j]; } } for j in 0..d { mu1[j] = ((mu1[j] / tr.len() as f64) as f32 as f64).clamp(lo[j], hi[j]); }
    // 이전 틱 붙이기
    let start: Vec<bool> = (0..n).map(|i| i == 0 || ep[i] != ep[i - 1]).collect();
    let df = d * (hist + 1);
    let mut xf = vec![0.0; n * df];
    for i in 0..n { for t in 0..=hist { for j in 0..d {
        let mut src: Option<usize> = Some(i);
        for _ in 0..t { src = match src { Some(s) if !start[s] => Some(s - 1), _ => None }; }
        xf[i * df + t * d + j] = match src { Some(s) => x[s * d + j], None => mu1[j] };
    } } }
    let (mut mu, mut sd) = (vec![0.0; df], vec![0.0; df]);
    for &i in &tr { for j in 0..df { mu[j] += xf[i * df + j]; } } for j in 0..df { mu[j] /= tr.len() as f64; }
    for &i in &tr { for j in 0..df { let v = xf[i * df + j] - mu[j]; sd[j] += v * v; } } for j in 0..df { sd[j] = (sd[j] / tr.len() as f64).sqrt() + 1e-6; }
    let xs: Vec<f64> = (0..n * df).map(|t| (xf[t] - mu[t % df]) / sd[t % df]).collect();
    let (mut ymu, mut ysd) = (vec![0.0; k], vec![1.0; k]);
    if !cls { for c in 0..k { let m: f64 = tr.iter().map(|&i| y[i * yc + c]).sum::<f64>() / tr.len() as f64; let v: f64 = tr.iter().map(|&i| (y[i * yc + c] - m).powi(2)).sum::<f64>() / tr.len() as f64; ymu[c] = m; ysd[c] = v.sqrt() + 1e-9; } }
    let target = |i: usize, c: usize| -> f64 { (y[i * yc + c] - ymu[c]) / ysd[c] };

    // 학습
    let mut sizes = vec![df]; sizes.extend(&hidden); sizes.push(k);
    let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D) ^ 0x5DEECE66D);
    let nl = sizes.len() - 1;
    let mut ls: Vec<Layer> = (0..nl).map(|j| { let (i, o) = (sizes[j], sizes[j + 1]); let sc = ((if j + 1 < nl { 2.0 } else { 1.0 }) / i as f64).sqrt(); Layer { w: (0..i * o).map(|_| rng.normal() * sc).collect(), b: vec![0.0; o], i, o } }).collect();
    let mut m1: Vec<(Vec<f64>, Vec<f64>)> = ls.iter().map(|l| (vec![0.0; l.w.len()], vec![0.0; l.o])).collect();
    let mut m2 = m1.clone();
    let row = |i: usize| -> &[f64] { &xs[i * df..(i + 1) * df] };
    let score = |ls: &[Layer]| -> f64 {
        let mut s = 0.0; for &i in &va { let z = forward(ls, row(i)).pop().unwrap();
            if cls { let am = (0..k).fold(0, |m, c| if z[c] > z[m] { c } else { m }); if am == y[i * yc] as usize { s += 1.0; } } else { for c in 0..k { s -= (z[c] - target(i, c)).powi(2); } } }
        s / va.len().max(1) as f64 };
    let (mut best, mut step) = (f64::NEG_INFINITY, 0i32);
    let mut best_ls: Vec<(Vec<f64>, Vec<f64>)> = ls.iter().map(|l| (l.w.clone(), l.b.clone())).collect();
    let t0 = Instant::now();
    for _ in 0..epochs {
        let order = rng.perm(tr.len());
        for chunk in order.chunks(batch) {
            let mut gw: Vec<(Vec<f64>, Vec<f64>)> = ls.iter().map(|l| (vec![0.0; l.w.len()], vec![0.0; l.o])).collect();
            for &oi in chunk {
                let i = tr[oi]; let acts = forward(&ls, row(i)); let z = acts.last().unwrap();
                let mut g: Vec<f64> = if cls { let mx = z.iter().cloned().fold(f64::NEG_INFINITY, f64::max); let e: Vec<f64> = z.iter().map(|v| (v - mx).exp()).collect(); let s: f64 = e.iter().sum(); let mut g: Vec<f64> = e.iter().map(|v| v / s).collect(); g[y[i * yc] as usize] -= 1.0; g.iter().map(|v| v / chunk.len() as f64).collect() }
                    else { (0..k).map(|c| 2.0 * (z[c] - target(i, c)) / (chunk.len() * k) as f64).collect() };
                for li in (0..nl).rev() {
                    let l = &ls[li]; let a_in = &acts[li];
                    for j in 0..l.o { if g[j] == 0.0 { continue; } gw[li].1[j] += g[j]; let r = &mut gw[li].0[j * l.i..(j + 1) * l.i]; for q in 0..l.i { r[q] += g[j] * a_in[q]; } }
                    if li > 0 { let mut gp = vec![0.0; l.i]; for j in 0..l.o { if g[j] == 0.0 { continue; } let r = &l.w[j * l.i..(j + 1) * l.i]; for q in 0..l.i { gp[q] += g[j] * r[q]; } } for q in 0..l.i { if a_in[q] <= 0.0 { gp[q] = 0.0; } } g = gp; }
                }
            }
            step += 1; let (c1, c2) = (1.0 - 0.9f64.powi(step), 1.0 - 0.999f64.powi(step));
            for li in 0..nl {
                let l = &mut ls[li];
                for t in 0..l.w.len() { let g = gw[li].0[t] + wd * l.w[t]; m1[li].0[t] = 0.9 * m1[li].0[t] + 0.1 * g; m2[li].0[t] = 0.999 * m2[li].0[t] + 0.001 * g * g; l.w[t] -= lr * (m1[li].0[t] / c1) / ((m2[li].0[t] / c2).sqrt() + 1e-8); }
                for t in 0..l.o { let g = gw[li].1[t]; m1[li].1[t] = 0.9 * m1[li].1[t] + 0.1 * g; m2[li].1[t] = 0.999 * m2[li].1[t] + 0.001 * g * g; l.b[t] -= lr * (m1[li].1[t] / c1) / ((m2[li].1[t] / c2).sqrt() + 1e-8); }
            }
        }
        let s = score(&ls); if s >= best { best = s; best_ls = ls.iter().map(|l| (l.w.clone(), l.b.clone())).collect(); }
    }
    let train_sec = t0.elapsed().as_secs_f64();
    for (l, (w, bb)) in ls.iter_mut().zip(best_ls) { l.w = w; l.b = bb; }
    // 흡수: 첫 층 (x-mu)/sd, 회귀면 끝 층 * ysd + ymu
    { let l = &mut ls[0]; for j in 0..l.o { let mut s = 0.0; for q in 0..l.i { l.w[j * l.i + q] /= sd[q]; s += l.w[j * l.i + q] * mu[q]; } l.b[j] -= s; } }
    if !cls { let l = ls.last_mut().unwrap(); for j in 0..l.o { for q in 0..l.i { l.w[j * l.i + q] *= ysd[j]; } l.b[j] = l.b[j] * ysd[j] + ymu[j]; } }
    let pred = |i: usize| -> Vec<f64> { forward(&ls, &xf[i * df..(i + 1) * df]).pop().unwrap() };
    let qual = |ix: &[usize]| -> f64 { if ix.is_empty() { return 0.0; } if cls { ix.iter().filter(|&&i| { let z = pred(i); (0..k).fold(0, |m, c| if z[c] > z[m] { c } else { m }) == y[i * yc] as usize }).count() as f64 / ix.len() as f64 } else { (ix.iter().map(|&i| { let z = pred(i); (0..k).map(|c| (z[c] - y[i * yc + c]).powi(2)).sum::<f64>() }).sum::<f64>() / (ix.len() * k) as f64).sqrt() } };
    let (qtr, qva, qte) = (qual(&tr), qual(&va), qual(&te));
    let nparam: usize = ls.iter().map(|l| l.w.len() + l.b.len()).sum();
    let qn = if cls { ["train", "val", "test"] } else { ["train_rmse", "val_rmse", "test_rmse"] };

    // .hwt 쓰기 (py/hwblocks_train.py 의 write_hwt 와 같은 꼴)
    let id = arg(&a, "--id").map(String::from).unwrap_or_else(|| std::path::Path::new(out).file_stem().unwrap().to_string_lossy().into());
    let hid_s: Vec<String> = hidden.iter().map(|h| h.to_string()).collect();
    let cls_s: Vec<String> = classes.iter().map(|c| format!("\"{}\"", esc(c))).collect();
    let mut meta = format!("{{\"id\":\"{}\",\"scene\":\"{}\",\"seed\":{},\"test_states\":{},\"task\":\"{}\",\"input_dim\":{},\"history\":{},\"hidden\":[{}],\"params\":{},\"tool\":\"rust hwtrain\",\"outside\":\"{}\"",
        esc(&id), esc(&std::path::Path::new(data).file_stem().unwrap().to_string_lossy()), seed, te.len(), task, d, hist, hid_s.join(","), nparam, outside);
    if cls { meta += &format!(",\"accuracy\":{:.6},\"train_accuracy\":{:.6},\"val_accuracy\":{:.6},\"classes\":[{}]}}", qte, qtr, qva, cls_s.join(",")); } else { meta += &format!(",\"test_rmse\":{:.6}}}", qte); }
    let mut l: Vec<String> = vec![format!("# hwtrain(러스트): 입력 {}{} -> {} {}", d, if hist > 0 { format!(" x 이전 {}틱", hist) } else { String::new() }, sizes[1..].iter().map(|s| s.to_string()).collect::<Vec<_>>().join(" -> "), if cls { "분류" } else { "값 맞히기" }),
        format!("제목 \"{}\"", esc(&id)), format!("학습연결 {{\"items\":[{}]}}", meta)];
    if cls { l.push("손잡이 최소차이 = 0 [0..50] \"1위-2위 점수 차이가 이 값 이상이면 확실=1\"".into()); }
    let mut names: Vec<String> = Vec::new();
    for i in 0..d {
        if outside == "clip" { l.push(format!("정하기 r{i} = 입력(x{i}, 최소=-1000000000, 최대=1000000000, 정수=거짓)")); l.push(format!("정하기 x{i} = 최소(최대(r{i}, {}), {})", num(lo[i]), num(hi[i]))); }
        else { l.push(format!("정하기 x{i} = 입력(x{i}, 최소={}, 최대={}, 정수=거짓)", num(lo[i]), num(hi[i]))); }
        names.push(format!("x{i}"));
    }
    if hist > 0 {
        l.push("정하기 새판 = 입력(새판, 최소=0, 최대=1, 정수=참)".into());
        for t in 1..=hist { for i in 0..d {
            let (lo_s, hi_s, mu_s) = (num(lo[i]), num(hi[i]), num(mu1[i]));
            l.push(format!("정하기 m{t}_{i} = 기억(m{t}_{i}, 최소={lo_s}, 최대={hi_s}, 처음={mu_s}, 정수=거짓)"));
            l.push(format!("정하기 p{t}_{i} = 고르기(새판, {mu_s}, m{t}_{i})"));
            l.push(format!("기억(m{t}_{i}, 최소={lo_s}, 최대={hi_s}, 처음={mu_s}, 정수=거짓, 다음={})", if t == 1 { format!("x{i}") } else { format!("p{}_{i}", t - 1) }));
        } for i in 0..d { names.push(format!("p{t}_{i}")); } }
    }
    let mut src = names;
    for (li, ly) in ls.iter().enumerate() {
        let last = li + 1 == ls.len(); let pre = if last { "z".to_string() } else { format!("h{li}_") };
        for j in 0..ly.o {
            let terms: Vec<String> = (0..ly.i).filter(|&q| ly.w[j * ly.i + q] as f32 != 0.0).map(|q| format!("{}*{}", num(ly.w[j * ly.i + q]), src[q])).collect();
            let body = if terms.is_empty() { num(ly.b[j]) } else { format!("가중합({}, 편향={})", terms.join(", "), num(ly.b[j])) };
            l.push(format!("정하기 {pre}{j} = {}", if last { body } else { format!("최대({body}, 0)") }));
        }
        src = (0..ly.o).map(|j| format!("{pre}{j}")).collect();
    }
    if cls {
        l.extend(["정하기 i0 = 0".into(), "정하기 m0 = z0".into(), "정하기 s0 = -1000000000".into()]);
        for c in 1..k { let p = c - 1; l.push(format!("정하기 i{c} = 고르기(크다(z{c}, m{p}), {c}, i{p})")); l.push(format!("정하기 s{c} = 고르기(크다(z{c}, m{p}), m{p}, 최대(s{p}, z{c}))")); l.push(format!("정하기 m{c} = 최대(z{c}, m{p})")); }
        l.push(format!("정하기 여유 = 빼기(m{0}, s{0})", k - 1)); l.push(format!("출력 종류 = i{}", k - 1)); l.push("출력 확실 = 크거나같다(여유, 최소차이)".into()); l.push("출력 여유 = 여유".into());
        for c in 0..k { l.push(format!("출력 점수{c} = z{c}")); }
    } else { for c in 0..k { l.push(format!("출력 값{c} = z{c}")); } }
    let hwt = l.join("\n") + "\n";
    fs::write(out, &hwt).expect("hwt 쓰기 실패");
    let stem = out.strip_suffix(".hwt").unwrap_or(out);
    // 대조 입력·기준 점수: 기억이 없으면 시험 행만, 있으면 모든 행 시간 순(새판 칸 포함)
    let rows: Vec<usize> = if hist > 0 { (0..n).collect() } else { te.clone() };
    let ticks: Vec<String> = rows.iter().map(|&i| { let mut v: Vec<String> = (0..d).map(|j| format!("{:?}", x_raw[i * d + j] as f32)).collect(); if hist > 0 { v.push((start[i] as u8).to_string()); } format!("[{}]", v.join(",")) }).collect();
    fs::write(format!("{stem}.test_inputs.json"), format!("[{}]", ticks.join(","))).unwrap();
    let refs: Vec<String> = rows.iter().map(|&i| format!("[{}]", pred(i).iter().map(|v| format!("{:?}", v)).collect::<Vec<_>>().join(","))).collect();
    fs::write(format!("{stem}.ref.json"), format!("[{}]", refs.join(","))).unwrap();
    let res = format!("{{\"task\":\"{}\",\"params\":{},\"train_sec\":{:.3},\"quality\":{{\"{}\":{},\"{}\":{},\"{}\":{}}},\"hwt_bytes\":{},\"rows\":{},\"tool\":\"rust hwtrain\"}}",
        task, nparam, train_sec, qn[0], qtr, qn[1], qva, qn[2], qte, hwt.len(), n);
    fs::write(format!("{stem}.metrics.json"), &res).unwrap();
    println!("{res}");
}
