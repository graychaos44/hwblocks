//! 글 회로의 문법, 펼치기, 범위 검사와 실행 회귀 시험.
use hwcore::{compile, export_hwc, parse_hwt, parse_hwt_with_knobs, Circuit, HwError, ProgramRunner};
use serde_json::json;
use std::collections::HashMap;

fn outputs(text: &str) -> Vec<Vec<f32>> {
    let h = parse_hwt(text).unwrap();
    let mut runner = ProgramRunner::new(&h.program);
    h.circuit["inputs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            runner.advance(row).unwrap();
            (0..runner.output_count()).map(|i| runner.output(i)).collect()
        })
        .collect()
}

#[test]
fn all_blocks_and_circuit_round_trip() {
    let h = parse_hwt(include_str!("../../../examples/hwt/all22.hwt")).unwrap();
    let second = compile(&h.circuit, &[]).unwrap();
    let bytes = h.export_hwc(h.circuit["inputs"].as_array().unwrap()).unwrap();
    assert_eq!(bytes, export_hwc(&second));
    assert!(Circuit::from_bytes(&bytes).is_ok());
    assert_eq!(h.tick_lines.len(), 3);
    assert_eq!(h.program.cells[0].name, "방향[0]");
}

#[test]
fn constants_knobs_and_short_circuit() {
    let text = r#"상수 값 = 반복 i = 0..3 -> (i-1+4)%4
손잡이 K = 2 [1..3] "표 높이"
상수 높이 = 구간합(k,0,6,그리고(k<길이(값), 값[k] != 0), 값[k]*K)
출력 선택 = 표(1, 반복 j = 0..1 -> 고르기(j==0, 값[j], 높이))
출력 최대 = 표(0, 반복 i = 0..0 -> 구간최대(k,0,3,0,값[k],-7))
틱 []"#;
    assert_eq!(outputs(text), vec![vec![12., -7.]]);
    let h = parse_hwt_with_knobs(text, &HashMap::from([("K".to_owned(), 3.)])).unwrap();
    let mut r = ProgramRunner::new(&h.program);
    r.advance(&json!([])).unwrap();
    assert_eq!(r.output(0), 18.);
    for (k, v) in [("K", 0.), ("없는값", 1.), ("K", f64::NAN)] {
        assert!(parse_hwt_with_knobs(text, &HashMap::from([(k.to_owned(), v)])).is_err());
    }
}

#[test]
fn nested_calls_memory_and_indices() {
    let text = r#"출력 첫째 = 외부(1)
출력 둘째 = 외부(2)
함수 외부(x)
  함수 증가(n)
    정하기 m = 기억(합, 최소=0, 최대=9, 정수=참)
    정하기 연결 = 기억(합, 최소=0, 최대=9, 정수=참, 다음=더하기(m,$n))
    결과 m
  끝
  반복 i = 2..0
    정하기 임시 = 정수식((i-1)%3)
    정하기 표값[i] = 임시
  끝
  결과 더하기(증가($x), 표값[x])
끝
틱 [] * 3"#;
    assert_eq!(outputs(text), vec![vec![0., 1.], vec![1., 3.], vec![2., 5.]]);
}

#[test]
fn ordered_inputs_ports_and_sentinels() {
    let text = r#"정하기 x = select(input(c, integer=TRUE), input(a, integer=TRUE), input(b, integer=TRUE), 순서="B,C,A")
입력묶음(묶음,1,1,최소=0,최대=8,없음=-2,대신=4)
정하기 v = port(x,{"kind":"onehot","n":2})
출력 결과 = vector(lane(v,0),lane(v,1),cell(묶음,0,0))
틱 [1,1,0,-1]
틱 [1,0,0,6]"#;
    assert_eq!(outputs(text), vec![vec![1., 0., 4.], vec![0., 1., 6.]]);
}

#[test]
fn per_cell_sentinels() {
    let text = r#"입력묶음(거리, 2, 3, 최소=0, 최대=10, 정수=거짓, 없음=-2, 대신=[0, 1.5, 2, 3, 4, 10])
입력묶음(목표, 1, 2, 최소=-5, 최대=5, 없음=9, 대신=[5, -3])
함수 읽기(r, c)
  결과 칸읽기(거리, r, (c+3)%3)
끝
반복 i = 1..0
  반복 j = 0..2
    정하기 d[i][j] = 읽기(정수식(i), 정수식(j))
  끝
끝
출력 d = 값묶음(d[0][0], d[0][1], d[0][2], d[1][0], d[1][1], d[1][2])
출력 g = 값묶음(칸읽기(목표, 0, 0), 칸읽기(목표, 0, 1))
출력 다시 = 칸읽기(거리, 1, 2)
틱 [-2, -2, -2, -2, -2, -2, 9, 9]
틱 [-0.5, -1, 0, 3.5, 7, 10, 6, 8]
틱 [10, 1, 4, 2, 0, 0.5, -5, 5]"#;
    assert_eq!(
        outputs(text),
        vec![
            vec![0., 1.5, 2., 3., 4., 10., 5., -3., 10.],
            vec![0., 1.5, 0., 3.5, 7., 10., 5., -3., 10.],
            vec![10., 1., 4., 2., 0., 0.5, -5., 5., 0.5],
        ]
    );
    let equal = text.replace("[0, 1.5, 2, 3, 4, 10]", "[7, 7, 7, 7, 7, 7]");
    let single = equal.replace("[7, 7, 7, 7, 7, 7]", "7");
    assert_eq!(parse_hwt(&equal).unwrap().circuit, parse_hwt(&single).unwrap().circuit);
    let scoped = r#"입력묶음(m, 1, 1, 없음=-2, 대신=[1])
함수 미사용()
  입력묶음(m, 1, 1, 없음=-2, 대신=[0])
  결과 칸읽기(m, 0, 0)
끝
출력 x = 칸읽기(m, 0, 0)
틱 [-2]"#;
    assert_eq!(outputs(scoped), vec![vec![1.]]);
}

#[test]
fn invalid_per_cell_sentinels() {
    for args in [
        "대신=[1,2]",
        "없음=-1, 대신=[]",
        "없음=-1, 대신=[1]",
        "없음=-1, 대신=[1,2,3]",
        "없음=-1, 대신=[1,10]",
        "없음=-1, 대신=[-1,2]",
        "없음=3, 대신=[1,2]",
        "없음=-1, 대신=[1,x]",
    ] {
        let text = format!("입력묶음(m, 1, 2, 최소=0, 최대=9, {args})\n출력 y = 칸읽기(m, 0, 0)");
        let err = parse_hwt(&text).err().unwrap();
        assert!(err.to_string().contains("문법 1:"), "{args} {err}");
    }
    assert!(parse_hwt("출력 x = 입력(x, 없음=-1, 대신=[0])").is_err());
    assert!(parse_hwt("출력 x = 칸읽기(m, 0, 0)\n입력묶음(m, 1, 1, 없음=-2, 대신=[0])").is_err());
}

#[test]
fn conditional_updates_and_reset() {
    let text = r#"정하기 x = 입력(x,정수=참)
정하기 y = 기억(y,최소=0,최대=10,정수=참)
갱신(y, x -> 4, x -> 5)
기억묶음(z,개수=2,최소=0,최대=10,정수=참,리셋=x,리셋값=[3,7])
묶음다음(z,0,1)
출력 묶음 = 값묶음(y,z[0],z[1])
틱 [1]
틱 [0] * 2"#;
    assert_eq!(
        outputs(text),
        vec![vec![0., 0., 0.], vec![4., 3., 7.], vec![4., 0., 1.]]
    );
}

#[test]
fn composite_math() {
    let rows=outputs("정하기 x = 입력(x,최소=-16,최대=16)\n출력 a = 내림(x)\n출력 b = 제곱근(x)\n출력 c = 나눗셈(3,x,아래=0.5,위=16)\n틱 [-1.5]\n틱 [4]");
    assert_eq!(rows[0][0], -2.);
    assert_eq!(rows[0][1], 0.);
    assert!((rows[0][2] + 2.).abs() < 0.000002);
    assert!((rows[1][1] - 2.).abs() < 0.000002);
    assert!((rows[1][2] - 0.75).abs() < 0.000001);
}

#[test]
fn signed_zero_survives_export_and_replay() {
    let h = parse_hwt("정하기 a = 입력(a)\n출력 b = 가중합(-0*a, 편향=-0)").unwrap();
    let bytes = h.export_hwc(&[]).unwrap();
    assert_eq!(bytes, export_hwc(&h.program));
    let saved = Circuit::from_bytes(&bytes).unwrap();
    assert_eq!(saved.layers[0].weights[0].to_bits(), 0x80000000);
    assert_eq!(saved.layers[0].biases[0].to_bits(), 0x80000000);

    let h = parse_hwt(
        r#"정하기 a = 입력(a, 처음=-0)
정하기 m = 기억(m, 최소=-1, 최대=1, 처음=-0)
기억(m, 최소=-1, 최대=1, 처음=-0, 다음=a)
출력 현재 = a
출력 이전 = m
틱 {}
틱 [0]
틱 [-0] * 3
틱 {"a":0}
틱 {"a":-0} * 2
틱 {}"#,
    )
    .unwrap();
    let ticks = h.circuit["inputs"].as_array().unwrap();
    let bytes = h.export_hwc(ticks).unwrap();
    let saved = Circuit::from_bytes(&bytes).unwrap();
    assert!(saved.cells.iter().all(|c| c.initial.to_bits() == 0x80000000));
    let mut replay = hwcore::Runner::new(&saved);
    let mut direct = ProgramRunner::new(&h.program);
    let inputs = [None, Some(0.), Some(-0.), Some(-0.), Some(-0.), Some(0.), Some(-0.), Some(-0.), None];
    assert_eq!(ticks.len(), inputs.len());
    for (tick, input) in ticks.iter().zip(inputs) {
        direct.advance(tick).unwrap();
        replay.advance(&[input]).unwrap();
        assert_eq!(replay.output(0).to_bits(), input.unwrap_or(-0.).to_bits());
        for j in 0..2 {
            assert_eq!(direct.cells()[j].to_bits(), replay.cells()[j].to_bits());
            assert_eq!(direct.next_cells()[j].to_bits(), replay.next_cells()[j].to_bits());
            assert_eq!(direct.output(j).to_bits(), replay.output(j).to_bits());
        }
    }
    assert!(h.export_hwc(&[json!([10])]).is_err());
}

#[test]
fn malformed_source_has_line_and_reason() {
    for line in [
        "출력 x = 더하기(1,",
        "출력 x = 나누기(1,3)",
        "정하기 x = 입력(x,격자=0)",
        "출력 x = 표(0)",
        "출력 x = 묶음칸(값묶음(),-1)",
        "반복 i = 1..1",
        "상수 v = 1/0",
        "출력 x = 정수식(1%0)",
        "출력 x = 처음참(k,0,20000,1)",
        "갱신(m,0)",
        "출력 x = 크다(1)",
        "정하기 x = 기억(x)",
        "손잡이 이름 = 7 [0..5]",
        "출력 y = 입력(x,대신=1)",
        "출력 a = 방향(x,0,0)",
        "출력 a = 포트규격(1,{\"kind\":\"onehot\",\"n\":0})",
        "출력 x = 입력묶음(이름,1,2)",
    ] {
        let err = parse_hwt(&format!("# 첫 줄\n{line}")).err().unwrap();
        assert!(matches!(err, HwError::Format(_)));
        assert!(err.to_string().contains(" 2:"), "{line} {err}");
    }
    let deep = format!("출력 x = {}1{}", "아니다(".repeat(10000), ")".repeat(10000));
    assert!(parse_hwt(&deep).is_err());
    let deep = format!("상수 M = {}1", "1+".repeat(10000));
    assert!(parse_hwt(&deep).is_err());
    let deep = format!("{}{}", "반복 i = 0..1\n".repeat(500), "끝\n".repeat(500));
    assert!(parse_hwt(&deep).is_err());
    assert!(parse_hwt("함수 f(x)\n결과 f($x)\n끝").is_err());
}

#[test]
fn reads_packed_library() {
    let h = parse_hwt(include_str!("../../../examples/hwt/connect4_move.hwt")).unwrap();
    assert_eq!(h.program.cells.len(), 42);
    assert_eq!(h.program.outputs.len(), 1);
}

#[test]
fn command_ticks_and_knobs() {
    let run = |file: &str, args: &[&str]| {
        std::process::Command::new(env!("CARGO_BIN_EXE_hwrun"))
            .arg("--hwt")
            .arg(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../../examples")
                    .join(file),
            )
            .args(args)
            .output()
            .unwrap()
    };
    let output = run("knobs/knobs_demo.hwt", &["--ticks", "2", "--knob", "THRESH=9"]);
    assert!(output.status.success());
    let result: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(result["ticks"].as_array().unwrap().len(), 2);
    assert_eq!(result["ticks"][1]["bits"]["outputs"]["켬"], "0x3f800000");
    let output = run("hwt/jump_table.hwt", &["--ticks", "3"]);
    assert!(output.status.success());
    let result: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(result["ticks"].as_array().unwrap().len(), 3);
    for n in ["0", "41", "-1"] {
        assert_eq!(run("hwt/toggle.hwt", &["--ticks", n]).status.code(), Some(1));
    }
}

#[test]
fn command_replays_signed_zero_from_file() {
    use std::{fs, path::Path, process::Command};

    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("hwt-zero-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let source = dir.join("zero.hwt");
    let binary = dir.join("zero.hwc");
    let inputs = dir.join("inputs.json");
    fs::write(&source, "출력 a = 입력(a)\n틱 [-0] * 2\n틱 [0]\n틱 {\"a\":-0}").unwrap();
    fs::write(&inputs, r#"{"inputs":[[-0],[-0.0],[0],{"a":-0}]}"#).unwrap();
    let ticks = |cmd: &mut Command| {
        let r = cmd.output().unwrap();
        assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
        let mut doc: serde_json::Value = serde_json::from_slice(&r.stdout).unwrap();
        doc["ticks"].take()
    };
    let run = || Command::new(env!("CARGO_BIN_EXE_hwrun"));
    let direct = ticks(run().arg("--hwt").arg(&source).arg("--export").arg(&binary));
    let replay = ticks(run().arg(&binary).arg(&inputs));
    fs::remove_dir_all(dir).unwrap();
    assert_eq!(direct, replay);
    for (i, want) in ["0x80000000", "0x80000000", "0x00000000", "0x80000000"].iter().enumerate() {
        assert_eq!(replay[i]["bits"]["outputs"]["a"], *want);
    }
}
