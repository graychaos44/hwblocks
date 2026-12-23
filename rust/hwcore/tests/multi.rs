//! 여러 회로의 같은 틱 실행과 칸별 중재를 독립적으로 대조한다.
use hwcore::multi::{Arbiter, Member, MultiRunner};
use hwcore::{export_hwc, hex, parse_hwt, Circuit};
use serde_json::{json, Value};
use std::fs;
use std::process::Command;

fn circuit(text: &str) -> Circuit {
    let source = parse_hwt(text).unwrap();
    Circuit::from_bytes(&export_hwc(&source.program)).unwrap()
}

fn member<'a>(name: &'a str, circuit: &'a Circuit, priority: i32, score: Option<&'a str>) -> Member<'a> {
    Member { name, circuit, priority, score }
}

fn example(args: &[&str]) -> Value {
    let run = Command::new(env!("CARGO_BIN_EXE_hwrun"))
        .args(["--multi", "../../examples/multi/move.json"])
        .args(args)
        .output()
        .unwrap();
    assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    serde_json::from_slice(&run.stdout).unwrap()
}

#[test]
fn example_matches_rules_for_all_modes() {
    assert_eq!(example(&[]), example(&["--arbiter", "order"]));
    for mode in ["order", "priority", "score"] {
        let result = example(&["--arbiter", mode]);
        let ticks = result["ticks"].as_array().unwrap();
        assert_eq!(ticks.len(), 5);
        let mut last = 0.0;
        for (i, (dir, risk)) in [(1., 0.), (1., 1.), (1., 1.), (-1., 2.), (-1., 0.)].into_iter().enumerate() {
            // 두 번째 틱은 동점, 세 번째 틱은 직전 틱에 선택되지 않은 후퇴 회로가 이긴다.
            let toward = 2.0 - risk;
            let away = risk + last;
            let retreat = mode == "priority" || (mode == "score" && away > toward);
            let winner = if retreat { "후퇴" } else { "접근" };
            let outputs = json!({
                "이동": hex(if retreat { -dir } else { dir }),
                "점수": hex(if retreat { away } else { toward }),
                "조준": hex(dir), "직전위험": hex(last)
            });
            let winners = json!({"이동": winner, "점수": winner, "조준": "접근", "직전위험": "후퇴"});
            assert_eq!(ticks[i], json!({"tick": i+1, "bits": {"outputs": outputs}, "winners": winners}), "{mode}");
            last = risk;
        }
    }
}

#[test]
fn mixed_files_keep_same_named_memory_separate() {
    // 두 토글의 기억 이름은 같고 누름 입력만 다르다. 목록 파일을 기준으로 상대 경로를 푼다.
    let dir = std::env::temp_dir().join(format!("hwcore-multi-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let text = include_str!("../../../examples/hwt/toggle.hwt");
    let binary = export_hwc(&parse_hwt(text).unwrap().program);
    fs::write(dir.join("left.hwc"), binary).unwrap();
    fs::write(dir.join("right.hwt"), text.replace("누름", "오른쪽")).unwrap();
    let doc = json!({
        "circuits": [
            {"file": "left.hwc", "name": "가", "score": "현재 켜짐"},
            {"file": "right.hwt", "name": "나", "score": "현재 켜짐"}
        ],
        "inputs": [[0, 1], [1, 0], [0, 1]]
    });
    let path = dir.join("list.json");
    fs::write(&path, doc.to_string()).unwrap();
    let run = Command::new(env!("CARGO_BIN_EXE_hwrun"))
        .arg("--multi")
        .arg(&path)
        .args(["--arbiter", "score"])
        .output()
        .unwrap();
    fs::remove_dir_all(dir).unwrap();
    assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    let result: Value = serde_json::from_slice(&run.stdout).unwrap();
    let ticks = result["ticks"].as_array().unwrap();
    assert_eq!(ticks.len(), 3);
    for (i, (source, value)) in [("가", 0.), ("나", 1.), ("가", 1.)].into_iter().enumerate() {
        assert_eq!(ticks[i]["winners"]["다음 켜짐"], source);
        assert_eq!(ticks[i]["bits"]["outputs"]["다음 켜짐"], hex(value));
    }
}

#[test]
fn three_writers_resolve_each_slot_and_keep_first_on_tie() {
    let a = circuit("출력 이동 = 1\n출력 점프 = 0\n출력 점수 = -3");
    let b = circuit("출력 이동 = 2\n출력 점프 = 1\n출력 신뢰 = -2");
    let c = circuit("출력 이동 = 3\n출력 확신 = -1");
    let members = [
        member("가", &a, 16_777_216, Some("점수")),
        member("나", &b, 16_777_217, Some("신뢰")),
        member("다", &c, 16_777_217, Some("확신")),
    ];
    // 인접한 큰 정수를 f32로 바꾸면 사라지는 차이도 보존한다.
    for (mode, expected) in
        [(Arbiter::Order, ["가", "가"]), (Arbiter::Priority, ["나", "나"]), (Arbiter::Score, ["다", "나"])]
    {
        let mut r = MultiRunner::new(&members, mode).unwrap();
        assert_eq!(r.advance(&[]).unwrap(), 1);
        assert_eq!([r.outputs()[0].source, r.outputs()[1].source], expected);
        assert_eq!(r.outputs().len(), 5);
    }
}

#[test]
fn bad_late_input_does_not_advance_any_memory() {
    let a = circuit(include_str!("../../../examples/hwt/counter.hwt"));
    let b = circuit(include_str!("../../../examples/hwt/toggle.hwt"));
    let members = [member("세기", &a, 0, None), member("스위치", &b, 0, None)];
    let mut r = MultiRunner::new(&members, Arbiter::Score).unwrap();
    assert_eq!(r.input_names(), ["증가량", "누름"]);
    assert_eq!(r.advance(&[Some(1.), Some(1.)]).unwrap(), 1);
    assert!(r.advance(&[Some(2.), Some(9.)]).unwrap_err().to_string().contains("스위치"));
    assert!(r.advance(&[None]).is_err());
    assert_eq!(r.outputs()[0].value, 0.);
    assert_eq!(r.advance(&[None, None]).unwrap(), 2);
    let get = |name: &str| r.outputs().iter().find(|o| o.name == name).unwrap().value;
    assert_eq!(get("현재 횟수"), 1.);
    assert_eq!(get("다음 횟수"), 2.);
    assert_eq!(get("현재 켜짐"), 1.);
    assert_eq!(get("다음 켜짐"), 0.);
    r.reset();
    assert!(r.outputs().is_empty());
    assert_eq!(r.advance(&[None, None]).unwrap(), 1);
    assert_eq!(r.outputs()[0].value, 0.);
    assert_eq!(r.outputs().last().unwrap().value, 0.);
}

#[test]
fn invalid_members_and_scores_are_rejected() {
    let c = circuit("출력 이동 = 1\n출력 점수 = 2");
    let new = |name| member(name, &c, 0, Some("점수"));
    assert!(MultiRunner::new(&[], Arbiter::Order).is_err());
    assert!(MultiRunner::new(&[new("가"), new("가")], Arbiter::Order).is_err());
    for score in [None, Some("없는칸")] {
        assert!(MultiRunner::new(&[new("가"), member("나", &c, 0, score)], Arbiter::Score).is_err());
    }
    let mut bad = c.clone();
    bad.outputs.push(bad.outputs[0].clone());
    assert!(MultiRunner::new(&[member("중복", &bad, 0, None)], Arbiter::Order).is_err());
    let mut bad = circuit("출력 이동 = 0\n출력 점수 = 2");
    for bias in &mut bad.layers[0].biases {
        *bias = f32::NAN;
    }
    let mut r = MultiRunner::new(&[new("가"), member("나", &bad, 0, Some("점수"))], Arbiter::Score).unwrap();
    assert!(r.advance(&[]).is_err());
    assert!(r.outputs().is_empty());
}
