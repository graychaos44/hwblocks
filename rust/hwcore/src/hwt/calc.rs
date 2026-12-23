//! 상수와 표 후보 계산식. 번호 식은 같은 연산 순서를 쓰되 정수 연산만 허용한다.
use super::*;
use crate::jsnum::{jmax, jmin};
use std::rc::Rc;

#[derive(Clone)]
pub(super) enum Constant {
    Num(f64),
    List(Rc<Vec<f64>>),
}
use Constant::{List, Num};
pub(super) type Constants = HashMap<String, Constant>;
type Bindings = HashMap<String, i64>;

struct Expr {
    at: Pos,
    op: String,
    args: Vec<Expr>,
    name: String,
    value: f64,
    height: usize,
}

fn expr(c: &mut Cursor, min: u8, depth: usize, index: bool) -> Result<Expr> {
    let t = c.next();
    let at = t.at;
    if depth > 200 {
        return Err(at.syntax("계산식이 너무 깊습니다"));
    }
    let mut e = Expr {
        at,
        op: t.s.clone(),
        args: vec![],
        name: String::new(),
        value: 0.,
        height: 0,
    };
    match t.kind {
        Kind::Num => {
            if index && !t.s.bytes().all(|v| v.is_ascii_digit()) {
                return Err(at.compile("번호 식에는 정수만 쓸 수 있습니다"));
            }
            e.op = "수".into();
            e.value =
                t.s.parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite())
                    .ok_or_else(|| at.syntax("잘못된 숫자입니다"))?;
        }
        Kind::Sym if t.s == "(" => {
            e = expr(c, 0, depth + 1, index)?;
            c.expect(")")?;
        }
        Kind::Sym if t.s == "-" || (!index && t.s == "+") => {
            e.op = if t.s == "-" { "음수" } else { "양수" }.into();
            e.args.push(expr(c, 4, depth + 1, index)?);
        }
        Kind::Word | Kind::Str if !index || t.kind == Kind::Word => {
            if !index && t.kind == Kind::Word && c.eat("(") {
                if matches!(t.s.as_str(), "수" | "변수" | "목록칸" | "음수" | "양수") {
                    return Err(at.syntax(format!("계산식에서 모르는 함수입니다 ({})", t.s)));
                }
                if !c.is(")") {
                    loop {
                        e.args.push(expr(c, 0, depth + 1, false)?);
                        if !c.eat(",") {
                            break;
                        }
                    }
                }
                c.expect(")")?;
            } else {
                e.name = t.s;
                e.op = "변수".into();
                if !index && c.is("[") && c.peek(2).s != ".." && !(c.peek(1).s == "-" && c.peek(3).s == "..") {
                    c.next();
                    e.op = "목록칸".into();
                    e.args.push(expr(c, 0, depth + 1, false)?);
                    c.expect("]")?;
                }
            }
        }
        _ => return Err(at.syntax("계산식이 필요합니다")),
    }
    // 연산자가 길게 이어지면 괄호 깊이보다 계산 나무가 더 깊을 수 있다.
    if !e.args.is_empty() {
        e.height = 1 + e.args.iter().map(|x| x.height).max().unwrap_or(0);
    }
    if e.height > 200 {
        return Err(at.syntax("계산식이 너무 깊습니다"));
    }
    while c.here().kind == Kind::Sym {
        let prec = match c.here().s.as_str() {
            "<" | ">" | "<=" | ">=" | "==" | "!=" if !index => 1,
            "+" | "-" => 2,
            "*" | "%" => 3,
            "/" if !index => 3,
            _ => break,
        };
        if prec < min {
            break;
        }
        let op = c.next();
        let b = expr(c, prec + 1, depth + 1, index)?;
        let height = 1 + e.height.max(b.height);
        if height > 200 {
            return Err(at.syntax("계산식이 너무 깊습니다"));
        }
        e = Expr {
            height,
            at: op.at,
            op: op.s,
            args: vec![e, b],
            name: String::new(),
            value: 0.,
        };
    }
    Ok(e)
}

struct Eval<'a> {
    consts: &'a Constants,
    vars: Bindings,
    index: bool,
}

fn range(a: f64, b: f64, at: Pos) -> Result<std::ops::RangeInclusive<i64>> {
    if a.fract() != 0. || b.fract() != 0. || a.abs().max(b.abs()) > 9007199254740991. || b - a >= 100000. {
        return Err(at.syntax("계산 범위는 정수로 100000칸까지입니다"));
    }
    Ok(a as i64..=b as i64)
}

impl Eval<'_> {
    fn num(&mut self, e: &Expr) -> Result<f64> {
        match self.eval(e)? {
            Num(x) if x.is_finite() => Ok(x),
            Num(_) => Err(e.at.syntax("계산 결과가 유한한 숫자가 아닙니다")),
            List(_) => Err(e.at.syntax("목록 대신 숫자가 필요합니다")),
        }
    }
    fn eval(&mut self, e: &Expr) -> Result<Constant> {
        let op = e.op.as_str();
        let a = &e.args;
        let err = || e.at.syntax(format!("계산식 '{op}' 의 이름이나 인자 수를 확인하세요"));
        let bit = |v: bool| f64::from(u8::from(v));
        let n = match op {
            "수" if a.is_empty() => e.value,
            "변수" | "목록칸" if !e.name.is_empty() => {
                let v = self
                    .vars
                    .get(&e.name)
                    .map(|&x| Num(x as f64))
                    .or_else(|| self.consts.get(&e.name).cloned())
                    .ok_or_else(|| e.at.syntax(format!("계산식에서 모르는 이름입니다 ({})", e.name)))?;
                if op == "변수" {
                    return Ok(v);
                }
                let List(items) = v else {
                    return Err(e.at.syntax("목록만 번호로 읽을 수 있습니다"));
                };
                let i = self.num(&a[0])?;
                if i.fract() != 0. || i < 0. || i >= items.len() as f64 {
                    return Err(e.at.syntax(format!("{}[{i}] 은 범위 밖입니다", e.name)));
                }
                items[i as usize]
            }
            "길이" if a.len() == 1 && a[0].op == "변수" => {
                let List(v) = self.eval(&a[0])? else {
                    return Err(err());
                };
                v.len() as f64
            }
            "고르기" if a.len() == 3 => {
                let i = if self.num(&a[0])? != 0. { 1 } else { 2 };
                return self.eval(&a[i]);
            }
            "그리고" | "또는" if a.len() >= 2 => {
                let stop = op == "또는";
                for arg in a {
                    if (self.num(arg)? != 0.) == stop {
                        return Ok(Num(bit(stop)));
                    }
                }
                bit(!stop)
            }
            "구간최소" | "구간최대" | "구간합" | "구간개수" => {
                let len = match op {
                    "구간개수" => 4..=4,
                    "구간합" => 5..=5,
                    _ => 5..=6,
                };
                if !len.contains(&a.len()) || a[0].op != "변수" {
                    return Err(err());
                }
                let name = &a[0].name;
                let r = range(self.num(&a[1])?, self.num(&a[2])?, e.at)?;
                let saved = self.vars.get(name).copied();
                let mut best = None;
                let mut sum = 0.;
                let mut count = 0.;
                for i in r {
                    self.vars.insert(name.clone(), i);
                    if self.num(&a[3])? == 0. {
                        continue;
                    }
                    count += 1.;
                    if op == "구간개수" {
                        continue;
                    }
                    let v = self.num(&a[4])?;
                    sum += v;
                    if best.is_none_or(|b| if op == "구간최소" { v < b } else { v > b }) {
                        best = Some(v);
                    }
                }
                if let Some(i) = saved {
                    self.vars.insert(name.clone(), i);
                } else {
                    self.vars.remove(name);
                }
                match op {
                    "구간합" => sum,
                    "구간개수" => count,
                    _ => match best {
                        Some(v) => v,
                        None if a.len() == 6 => self.num(&a[5])?,
                        _ => return Err(e.at.syntax("조건에 맞는 칸이 없습니다. 비었을 때 값을 적어 주세요")),
                    },
                }
            }
            "최소" | "최대" if !a.is_empty() => {
                let mut v = self.num(&a[0])?;
                for x in &a[1..] {
                    let y = self.num(x)?;
                    v = if op == "최소" { jmin(v, y) } else { jmax(v, y) };
                }
                v
            }
            _ if a.len() == 1 => {
                let x = self.num(&a[0])?;
                match op {
                    "음수" => -x,
                    "양수" => x,
                    "절댓값" => x.abs(),
                    "내림" => x.floor(),
                    "올림" => x.ceil(),
                    "아니다" => bit(x == 0.),
                    _ => return Err(err()),
                }
            }
            _ if a.len() == 2 => {
                let x = self.num(&a[0])?;
                let y = self.num(&a[1])?;
                match op {
                    "+" | "더하기" => x + y,
                    "-" | "빼기" => x - y,
                    "*" | "곱하기" => x * y,
                    "%" if self.index => {
                        if y <= 0. {
                            return Err(e.at.compile("번호 식의 나머지 뒤 수는 1 이상이어야 합니다"));
                        }
                        ((x % y) + y) % y
                    }
                    "/" | "%" | "나머지" if y == 0. => return Err(e.at.syntax("0으로 나눌 수 없습니다")),
                    "/" => x / y,
                    "%" | "나머지" => x - (x / y).floor() * y,
                    "<" | "작다" => bit(x < y),
                    "<=" | "작거나같다" => bit(x <= y),
                    ">" | "크다" => bit(x > y),
                    ">=" | "크거나같다" => bit(x >= y),
                    "==" | "같다" => bit(x == y),
                    "!=" | "다르다" => bit(x != y),
                    _ => return Err(err()),
                }
            }
            _ => return Err(err()),
        };
        Ok(Num(n))
    }
}

pub(super) fn index(s: &str, vars: &Bindings, at: Pos) -> Result<i64> {
    if let Ok(n) = s.parse::<i64>() {
        return integer(n as f64, at);
    }
    if let Some(&n) = vars.get(s) {
        return Ok(n);
    }
    let bad = || at.compile(format!("번호 식의 반복 변수와 정수 연산을 확인하세요 ({s})"));
    let mut c = Cursor::new(s).map_err(|_| bad())?;
    let e = expr(&mut c, 0, 0, true).map_err(|_| bad())?;
    if c.here().kind != Kind::End {
        return Err(bad());
    }
    let mut env = Eval {
        vars: vars.clone(),
        consts: &Constants::new(),
        index: true,
    };
    integer(env.num(&e).map_err(|_| bad())?, at)
}

pub(super) fn generator(c: &Cursor) -> bool {
    c.here().kind == Kind::Word && c.here().s == "반복" && c.peek(1).kind == Kind::Word && c.peek(2).s == "="
}

pub(super) fn constant(c: &mut Cursor, consts: &Constants) -> Result<Constant> {
    let mut env = Eval {
        vars: Bindings::new(),
        consts,
        index: false,
    };
    let mut list = Vec::new();
    if generator(c) {
        let at = c.next().at;
        let var = c.next().s;
        c.expect("=")?;
        let a = env.num(&expr(c, 0, 0, false)?)?;
        c.expect("..")?;
        let b = env.num(&expr(c, 0, 0, false)?)?;
        if a > b {
            return Err(at.syntax("반복 범위가 거꾸로입니다"));
        }
        c.expect("->")?;
        let body = expr(c, 0, 0, false)?;
        for i in range(a, b, at)? {
            env.vars.insert(var.clone(), i);
            list.push(env.num(&body)?);
        }
    } else if c.eat("[") {
        if !c.is("]") {
            loop {
                list.push(env.num(&expr(c, 0, 0, false)?)?);
                if !c.eat(",") {
                    break;
                }
            }
        }
        c.expect("]")?;
    } else {
        return env.eval(&expr(c, 0, 0, false)?);
    }
    Ok(List(Rc::new(list)))
}
