//! 다른 프로그램에 회로를 붙여 쓰는 최소 예제(이슈 #2 3-3).
//! JSON 없이 .hwc 하나를 읽고, 미리 잡아 둔 고정 f32 버퍼만으로 틱을 돌리며 틱당 지연을 잰다.
//!
//!   cargo run --release --offline --manifest-path rust/hwcore/Cargo.toml --example embed -- out/counter.hwc 100000
//!
//! 입력은 매 틱 "넣을 값" 또는 None(기억 값 유지)이다. 여기서는 입력 칸마다 0/1 을 번갈아 넣는다.
use hwcore::{Circuit, Runner};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(1).map(String::as_str).unwrap_or("out/counter.hwc");
    let ticks: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(100_000);

    let circuit = Circuit::from_file(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut r = Runner::new(&circuit);
    let (n_in, n_out) = (r.input_count(), r.output_count());

    // 고정 버퍼: 루프 안에서 새로 잡는 메모리 없음(Runner::advance 도 안 잡는다).
    let mut input: Vec<Option<f32>> = vec![None; n_in];
    let mut output = vec![0f32; n_out];
    let mut lat_ns = vec![0u32; ticks];
    let mut checksum = 0f64;

    for t in 0..ticks {
        for (i, x) in input.iter_mut().enumerate() {
            *x = Some(((t + i) & 1) as f32);
        }
        let start = Instant::now();
        if let Err(e) = r.advance(&input) {
            // 범위를 벗어난 입력은 오류로 돌아온다(멈추지 않는다). 처음 상태로 돌리고 계속.
            eprintln!("틱 {t}: {e} -> reset");
            r.reset();
            continue;
        }
        for (i, o) in output.iter_mut().enumerate() {
            *o = r.output(i);
        }
        lat_ns[t] = start.elapsed().as_nanos().min(u32::MAX as u128) as u32;
        checksum += output.iter().map(|&v| v as f64).sum::<f64>();
    }

    lat_ns.sort_unstable();
    let q = |p: f64| lat_ns[((ticks as f64 - 1.0) * p) as usize];
    println!("회로 {path} · 입력 {n_in} · 출력 {n_out} · 틱 {ticks}");
    println!("틱당 ns: 가운데 {} · 99% {} · 99.9% {} · 최대 {}", q(0.5), q(0.99), q(0.999), q(1.0));
    println!("출력 합(대조용) {checksum}");
}
