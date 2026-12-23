//! 내림과 범위를 정한 나눗셈, 제곱근을 기본 블록의 조합으로 만든다.
use super::*;
use crate::jsnum::{floor_log2, pow2};

pub(super) fn floor(src: &mut Source, at: Pos, x: Id) -> Block {
    let zero = src.push(Block::number(at, 0.));
    let pos = src.push(binary(at, "arithmetic", "max", x, zero));
    let neg = src.push(binary(at, "arithmetic", "min", x, zero));
    let neg = src.push(binary(at, "arithmetic", "subtract", zero, neg));
    let round = |v| Block::new(at, "decision", json!({"MODE":"boolean"})).input("A", v);
    let p = src.push(round(pos));
    let n = src.push(round(neg));
    let a = src.push(binary(at, "decision", ">", p, pos));
    let b = src.push(binary(at, "decision", ">", neg, n));
    let down = src.push(binary(at, "arithmetic", "subtract", p, a));
    let up = src.push(binary(at, "arithmetic", "add", n, b));
    binary(at, "arithmetic", "subtract", down, up)
}

pub(super) fn newton(src: &mut Source, at: Pos, ids: &[Id], lo: f64, hi: f64) -> Result<Block> {
    let sqrt = ids.len() == 1;
    if !sqrt {
        let b = &src.blocks[ids[1]];
        if b.kind == "number" && (1. / b.num("VALUE")).is_finite() {
            let w = f(1. / b.num("VALUE"));
            if !w.is_finite() {
                return Err(at.compile("역수가 유한한 f32 범위를 넘습니다"));
            }
            return Ok(Block::new(at, "arithmetic", json!({"MODE":"scale","SCALE":w})).input("A", ids[0]));
        }
    }
    if lo <= 0. || hi < lo {
        return Err(at.syntax("아래와 위가 필요합니다. 0 < 아래 <= 위여야 합니다"));
    }
    let (start, end) = if sqrt {
        let start = floor_log2(lo).div_euclid(2) + 1;
        let j = floor_log2(hi).div_euclid(2);
        (start, start.max(j + i64::from(pow2(2 * j) != hi)))
    } else {
        (floor_log2(lo), floor_log2(hi))
    };
    if end - start > if sqrt { 40 } else { 60 } {
        return Err(at.syntax("계산 범위가 너무 넓습니다"));
    }
    let op = if sqrt { "제곱근" } else { "나눗셈" };
    let label = |x: f64| {
        js_str(Some(&json!(x)))
            .replace('.', "p")
            .replace('-', "m")
            .replace('+', "")
    };
    let name = format!("__{op}_{}_{}", label(lo), label(hi));
    if !src.funcs.contains_key(&name) {
        // 구간마다 배율을 바꾸고 뉴턴 방법을 세 번 적용한다.
        let step = |factor: fn(i64) -> f64| -> Result<String> {
            let mut terms = vec![];
            for i in start + 1..=end {
                let weight = factor(i) - factor(i - 1);
                let bound = if sqrt { pow2(2 * (i - 1)) } else { pow2(i) };
                terms.push(format!("{weight:e}*크거나같다(m, {bound:e})"));
            }
            if !factor(start).is_finite() {
                return Err(at.compile("배율이 유한한 숫자 범위를 넘습니다"));
            }
            terms.push(format!("편향={:e}", factor(start)));
            Ok(format!("가중합({})", terms.join(",")))
        };
        let mut lines = if sqrt {
            vec![
                format!("함수 {name}(a)"),
                format!("정하기 m = 자르기($a, 0, {hi:e})"),
                format!("정하기 s = {}", step(|i| pow2(-2 * i))?),
                format!("정하기 u = {}", step(pow2)?),
                "정하기 t = 곱하기(m,s)".into(),
                "정하기 y0 = 가중합(-1.218*t, 편향=2.132)".into(),
            ]
        } else {
            vec![
                format!("함수 {name}(a,b)"),
                format!("정하기 m = 자르기(절댓값($b), {lo:e}, {hi:e})"),
                format!("정하기 c = {}", step(|i| pow2(-i - 1))?),
                "정하기 t = 곱하기(m,c)".into(),
                format!("정하기 x0 = 가중합({}*t, 편향={})", -32. / 17., 48. / 17.),
            ]
        };
        for i in 0..3 {
            lines.push(if sqrt {
                format!(
                    "정하기 y{} = 곱하기(y{i}, 가중합(-0.5*곱하기(t,곱하기(y{i},y{i})), 편향=1.5))",
                    i + 1
                )
            } else {
                format!("정하기 x{} = 곱하기(x{i}, 가중합(-1*곱하기(t,x{i}), 편향=2))", i + 1)
            });
        }
        if sqrt {
            lines.push("결과 곱하기(곱하기(t,y3),u)".into());
        } else {
            lines.push("정하기 s = 가중합(-2*크다(0,$b), 편향=1)".into());
            lines.push("결과 곱하기($a,곱하기(곱하기(c,x3),s))".into());
        }
        lines.push("끝".into());
        let generated = parse::parse(&lines.join("\n"), &HashMap::new()).map_err(|e| at.compile(e))?;
        let offset = src.blocks.len();
        for mut b in generated.blocks {
            b.at = at;
            for (_, i) in &mut b.inputs {
                *i += offset;
            }
            for i in &mut b.body {
                *i += offset;
            }
            if b.kind == "function" {
                src.define(b)?;
            } else {
                src.push(b);
            }
        }
    }
    Ok(Block::new(at, "call", json!({"NAME":name})).numbered(ids))
}
