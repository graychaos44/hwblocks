//! 없는 시험 파일은 저장소 맨 위에서 아래 안내대로 만든다.
//! 전체 검사나 학습 자료 없이도 러스트 실행기와 파이썬 표준 라이브러리만으로 준비할 수 있다.
use hwcore::{Circuit, Runner};
use std::path::PathBuf;

fn out_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../out")
}

const HOW_TO_MAKE: &str = r#"저장소 맨 위에서 시험 파일을 먼저 만드세요.
cargo build --offline -j 4 --bin hwrun --manifest-path rust/hwcore/Cargo.toml
mkdir -p out
for n in toggle table counter_full duel_env; do
    test -s "out/$n.hwc" || rust/hwcore/target/debug/hwrun --circuit "examples/$n.json" --export "out/$n.hwc" > /dev/null
done
python3 tools/make_rust_bad.py"#;

fn read_hwc(name: &str) -> Vec<u8> {
    let p = out_dir().join(format!("{name}.hwc"));
    std::fs::read(&p).unwrap_or_else(|e| panic!("{} 읽기 실패 {e}. {HOW_TO_MAKE}", p.display()))
}

fn run_a_few(c: &Circuit) {
    let mut r = Runner::new(c);
    let none = vec![None; r.input_count()];
    for _ in 0..3 {
        if r.advance(&none).is_err() {
            break;
        }
    }
}

#[test]
fn bad_files_are_errors_and_ok_files_load() {
    let dir = out_dir().join("rust_bad");
    let mut bad = 0;
    let mut ok = 0;
    for e in std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{} 읽기 실패 {e}. {HOW_TO_MAKE}", dir.display())) {
        let p = e.unwrap().path();
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        let bytes = std::fs::read(&p).unwrap();
        let res = Circuit::from_bytes(&bytes);
        if name.starts_with("bad_") {
            assert!(res.is_err(), "{name} should be rejected");
            bad += 1;
        } else if name.starts_with("ok_") {
            let c = res.unwrap_or_else(|e| panic!("{name} should load: {e}"));
            run_a_few(&c);
            ok += 1;
        }
    }
    assert!(bad >= 10, "손상 파일이 {bad}개뿐입니다. {HOW_TO_MAKE}");
    assert!(ok >= 1, "호환 시험 파일이 없습니다. {HOW_TO_MAKE}");
}

#[test]
fn every_prefix_is_an_error_or_loads_without_panic() {
    for name in ["toggle", "table", "counter_full"] {
        let b = read_hwc(name);
        assert!(Circuit::from_bytes(&b).is_ok());
        for n in 0..b.len() {
            let r = Circuit::from_bytes(&b[..n]);
            if n + 4 <= b.len() {
                assert!(r.is_err(), "{name}: prefix {n} of {} should fail", b.len());
            }
        }
    }
}

#[test]
fn random_byte_mutations_never_panic() {
    let mut s: u64 = 0x1234_5678_9abc_def1;
    let mut next = move || {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        s
    };
    let mut loaded = 0u32;
    let mut total = 0u32;
    for name in ["toggle", "table", "counter_full", "duel_env"] {
        let b = read_hwc(name);
        for _ in 0..20000 {
            let mut m = b.clone();
            let flips = 1 + (next() % 4) as usize;
            for _ in 0..flips {
                let at = (next() as usize) % m.len();
                match next() % 3 {
                    0 => m[at] = next() as u8,
                    1 => m[at] ^= 1 << (next() % 8),
                    _ => m[at] = 0xFF,
                }
            }
            total += 1;
            if let Ok(c) = Circuit::from_bytes(&m) {
                loaded += 1;
                run_a_few(&c);
            }
        }
    }
    eprintln!("mutations: {total}, still loaded (valid by chance): {loaded}");
}
