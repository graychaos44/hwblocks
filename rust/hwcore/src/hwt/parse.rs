//! 문장, 식, 필드와 별칭을 읽는다. 함수는 모두 읽은 뒤에 호출을 펼친다.
use super::*;
use calc::{Constant, Constants};

struct MemoryGroup {
    cells: Vec<Value>,
    reset: Option<Vec<f64>>,
    connected: bool,
}

struct Parser {
    c: Cursor,
    src: Source,
    constants: Constants,
    knobs: HashMap<String, f64>,
    overrides: HashMap<String, f64>,
    user: HashSet<String>,
    libs: HashMap<String, String>,
    groups: HashMap<String, MemoryGroup>,
    sentinels: HashMap<String, Sentinel>,
    read: HashSet<String>,
    nesting: usize,
}

pub(super) fn parse(text: &str, overrides: &HashMap<String, f64>) -> Result<Source> {
    let c = Cursor::new(text)?;
    let user = c
        .tokens
        .windows(3)
        .filter(|a| a[0].s == "함수" && a[1].kind == Kind::Word && a[2].s == "(")
        .map(|a| a[1].s.clone())
        .collect();
    let mut p = Parser {
        c,
        src: Source::default(),
        user,
        constants: HashMap::new(),
        knobs: HashMap::new(),
        overrides: overrides.clone(),
        libs: HashMap::new(),
        groups: HashMap::new(),
        sentinels: HashMap::new(),
        read: HashSet::new(),
        nesting: 0,
    };
    let (top, _) = p.body("파일", Pos(1, 1), 0)?;
    p.src.top = top;
    if let Some(name) = p.overrides.keys().next() {
        return Err(Pos(1, 1).syntax(format!("파일에 없는 손잡이입니다 ({name})")));
    }
    // 갱신은 뒤에 나온 선언도 참조할 수 있다.
    let mut decl = HashMap::new();
    for b in &p.src.blocks {
        if b.kind == "memory" {
            decl.entry(b.name().to_string()).or_insert_with(|| b.fields.clone());
        }
    }
    for b in &mut p.src.blocks {
        if b.kind == "update" {
            b.fields = decl
                .get(b.name())
                .ok_or_else(|| b.at.syntax(format!("갱신할 기억 칸의 선언이 없습니다 ({})", b.name())))?
                .clone();
            b.kind = "memory".into();
        }
    }
    Ok(p.src)
}

impl Parser {
    fn eol(&mut self) -> Result<()> {
        if self.c.eat("\n") || self.c.here().kind == Kind::End {
            Ok(())
        } else {
            Err(self.c.here().at.syntax("문장 뒤에 줄바꿈이 필요합니다"))
        }
    }
    fn body(&mut self, ctx: &str, at: Pos, depth: usize) -> Result<(Vec<Id>, Option<Id>)> {
        if depth > 48 {
            return Err(at.syntax("문장 중첩이 너무 깊습니다"));
        }
        let mut body = vec![];
        let mut result = None;
        loop {
            while self.c.eat("\n") {}
            // 문장과 식을 합친 중첩을 제한해 잘못된 입력도 오류로 돌려준다.
            self.nesting = 2 * depth;
            let t = self.c.here().clone();
            let pos = t.at;
            if t.kind == Kind::End {
                if ctx != "파일" {
                    return Err(at.syntax(format!("{ctx}을 닫는 '끝' 이 필요합니다")));
                }
                break;
            }
            let word = if t.kind == Kind::Word { t.s.as_str() } else { "" };
            let stmt = if self.c.peek(1).s == "(" { "" } else { word };
            if stmt == "끝" {
                if ctx == "파일" {
                    return Err(pos.syntax("짝 없는 끝입니다"));
                }
                self.c.next();
                self.eol()?;
                break;
            }
            if matches!(stmt, "제목" | "틱" | "사용" | "학습연결" | "출력" | "손잡이") && ctx != "파일"
                || matches!(word, "기억묶음" | "묶음다음" | "갱신") && self.c.peek(1).s == "(" && ctx != "파일"
                || stmt == "함수" && ctx == "반복"
                || stmt == "결과" && ctx != "함수"
            {
                return Err(pos.syntax(format!("{ctx} 안에서 '{word}' 문장을 쓸 수 없습니다")));
            }
            match stmt {
                "제목" => {
                    self.c.next();
                    if self.c.next().kind != Kind::Str {
                        return Err(pos.syntax("제목 뒤에는 따옴표로 감싼 글이 필요합니다"));
                    }
                }
                "틱" => {
                    self.c.next();
                    self.tick(pos)?;
                }
                "학습연결" => {
                    self.c.next();
                    self.src.learned = self.c.json()?["items"].take();
                }
                "사용" => {
                    self.c.next();
                    loop {
                        let loc = self.c.here().at;
                        let name = self.c.name()?;
                        let (id, full) = library::load(&mut self.src, loc, &name)?;
                        self.libs.insert(id, full);
                        self.c.eat(",");
                        if self.c.is("\n") || self.c.here().kind == Kind::End {
                            break;
                        }
                    }
                }
                "상수" | "손잡이" if self.c.peek(2).s == "=" => {
                    self.c.next();
                    let name = self.c.name()?;
                    self.c.expect("=")?;
                    if self.constants.contains_key(&name) {
                        return Err(pos.syntax(format!("상수나 손잡이 이름이 겹칩니다 ({name})")));
                    }
                    let mut value = calc::constant(&mut self.c, &self.constants)?;
                    if stmt == "손잡이" {
                        let Constant::Num(n) = value else {
                            return Err(pos.syntax("손잡이 기본값은 숫자여야 합니다"));
                        };
                        let chosen = self.overrides.remove(&name).unwrap_or(n);
                        if !n.is_finite() || !chosen.is_finite() {
                            return Err(pos.syntax("유한한 손잡이 값이 필요합니다"));
                        }
                        if self.c.eat("[") {
                            let lo = self.c.number()?;
                            self.c.expect("..")?;
                            let hi = self.c.number()?;
                            self.c.expect("]")?;
                            if lo > hi || n < lo || n > hi || chosen < lo || chosen > hi {
                                return Err(pos.syntax(format!("손잡이 {name}의 범위와 값을 확인하세요")));
                            }
                        }
                        if self.c.here().kind == Kind::Str {
                            self.c.next();
                        }
                        self.knobs.insert(name.clone(), chosen);
                        value = Constant::Num(chosen);
                    }
                    self.constants.insert(name, value);
                }
                "함수" => {
                    self.c.next();
                    let name = self.c.name()?;
                    self.c.expect("(")?;
                    let mut params = vec![];
                    if !self.c.is(")") {
                        loop {
                            params.push(self.c.name()?);
                            if !self.c.eat(",") {
                                break;
                            }
                        }
                    }
                    self.c.expect(")")?;
                    let mut fields = json!({"NAME":name,"PARAMS":params.join(",")});
                    while self.c.here().kind == Kind::Word {
                        let key = self.c.next();
                        self.c.expect("=")?;
                        match key.s.as_str() {
                            "포트" => fields["ports"] = self.c.json()?,
                            "라이브러리" => fields["libraryId"] = json!(self.c.name()?),
                            _ => return Err(key.at.syntax("알 수 없는 함수 속성입니다")),
                        }
                    }
                    self.eol()?;
                    let (setup, v) = self.body("함수", pos, depth + 1)?;
                    let v = v.ok_or_else(|| pos.syntax(format!("함수 '{name}' 에 결과 식이 없습니다")))?;
                    let mut def = Block::new(pos, "function", fields).input("VALUE", v);
                    def.body = setup;
                    self.src.define(def)?;
                    continue;
                }
                "결과" => {
                    self.c.next();
                    result = Some(self.expr()?);
                }
                "반복" => {
                    self.c.next();
                    let var = self.c.next();
                    if var.kind != Kind::Word {
                        return Err(var.at.syntax("반복 변수 이름이 필요합니다"));
                    }
                    self.c.expect("=")?;
                    let a = self.c.number()?;
                    self.c.expect("..")?;
                    let b = self.c.number()?;
                    self.eol()?;
                    let mut block = Block::new(pos, "loop", json!({"VAR":var.s,"A":a,"B":b}));
                    block.body = self.body("반복", pos, depth + 1)?.0;
                    body.push(self.src.push(block));
                    continue;
                }
                "정하기" | "출력" => {
                    self.c.next();
                    let name = self.c.name()?;
                    let block = if stmt == "정하기" {
                        if self.knobs.contains_key(&name) {
                            return Err(pos.syntax("손잡이 이름을 다시 정할 수 없습니다"));
                        }
                        Block::new(pos, "let", json!({"NAME":name,"indices":self.indices()?}))
                    } else {
                        Block::new(pos, "output", json!({"NAME":name}))
                    };
                    self.c.expect("=")?;
                    let v = self.expr()?;
                    body.push(self.src.push(block.input("VALUE", v)));
                }
                _ if matches!(word, "기억묶음" | "묶음다음" | "갱신") && self.c.peek(1).s == "(" => {
                    self.c.next();
                    let args = self.args(word)?;
                    self.memory(pos, word, args, &mut body)?;
                }
                _ => {
                    let v = self.expr()?;
                    if ctx != "파일" && self.src.blocks[v].kind != "group" {
                        return Err(pos.syntax("반복과 함수 안에는 준비 문장만 넣어 주세요"));
                    }
                    body.push(v);
                }
            }
            self.eol()?;
        }
        Ok((body, result))
    }
    fn tick(&mut self, at: Pos) -> Result<()> {
        let v = if self.c.here().kind == Kind::Json {
            self.c.json()?
        } else {
            json!(self.numbers()?)
        };
        let repeat = self.c.eat("*");
        let count_at = self.c.here().at;
        let n = if repeat { self.c.number()? } else { 1. };
        if n.fract() != 0. || !(1.0..=100000.).contains(&n) {
            return Err(count_at.syntax("틱 되풀이는 1..100000 정수여야 합니다"));
        }
        // 되풀이하는 입력도 원래 숫자의 부호 비트를 바꾸지 않는다.
        for _ in 0..n as usize {
            self.src.ticks.push(v.clone());
            self.src.tick_lines.push(at.0);
        }
        Ok(())
    }
    fn numbers(&mut self) -> Result<Vec<f64>> {
        self.c.expect("[")?;
        let mut list = vec![];
        if !self.c.is("]") {
            loop {
                list.push(self.c.number()?);
                if !self.c.eat(",") {
                    break;
                }
            }
        }
        self.c.expect("]")?;
        Ok(list)
    }
    fn indices(&mut self) -> Result<Vec<String>> {
        let mut list = vec![];
        while self.c.eat("[") {
            if list.len() == 2 {
                return Err(self.c.here().at.syntax("번호는 두 개까지입니다"));
            }
            list.push(self.raw()?);
            self.c.expect("]")?;
        }
        Ok(list)
    }
    fn raw(&mut self) -> Result<String> {
        let at = self.c.here().at;
        let mut s = String::new();
        let mut depth = 0;
        while self.c.here().kind != Kind::End && !self.c.is("\n") {
            if depth == 0 && (self.c.is(",") || self.c.is("]") || self.c.is(")")) {
                break;
            }
            if self.c.is("(") {
                depth += 1;
            } else if self.c.is(")") {
                depth -= 1;
            }
            if !matches!(self.c.here().kind, Kind::Word | Kind::Sym | Kind::Num) {
                return Err(at.syntax("잘못된 번호 식입니다"));
            }
            if !s.is_empty() {
                s.push(' ');
            }
            s.push_str(&self.c.next().s);
        }
        if s.is_empty() {
            Err(at.syntax("번호 식이 필요합니다"))
        } else {
            Ok(s)
        }
    }
    fn expr(&mut self) -> Result<Id> {
        let t = self.c.here().clone();
        let at = t.at;
        let b = if t.kind == Kind::Num || self.c.is("-") {
            Block::number(at, self.c.number()?)
        } else if self.c.eat("$") {
            let n = self.c.next();
            if n.kind != Kind::Word {
                return Err(at.syntax("매개 이름이 필요합니다"));
            }
            Block::new(at, "arg", json!({"NAME":n.s}))
        } else if matches!(t.kind, Kind::Word | Kind::Str) {
            self.c.next();
            if t.kind == Kind::Word && self.c.is("(") {
                let mut op = alias(&t.s);
                let direct = signature(op).is_none() && (self.user.contains(&t.s) || self.libs.contains_key(&t.s));
                if direct {
                    op = DIRECT;
                }
                if signature(op).is_none() || matches!(op, "기억묶음" | "묶음다음" | "갱신") {
                    return Err(at.syntax(format!("알 수 없는 식 이름입니다 ({})", t.s)));
                }
                if self.nesting >= 96 {
                    return Err(at.syntax("식이 너무 깊습니다"));
                }
                self.nesting += 1;
                let mut args = self.args(op)?;
                self.nesting -= 1;
                if direct {
                    args.name = t.s.clone();
                }
                let mut b = self.build(at, op, &args)?;
                if let Some(order) = args.order {
                    let mut rest = std::mem::take(&mut b.inputs);
                    let err = || at.syntax("순서에 입력 키를 한 번씩 적어 주세요");
                    for key in order.split(',').map(str::trim) {
                        let i = rest.iter().position(|(k, _)| k == key).ok_or_else(err)?;
                        b.inputs.push(rest.remove(i));
                    }
                    if !rest.is_empty() {
                        return Err(err());
                    }
                }
                b
            } else if let Some(&v) = self.knobs.get(&t.s).filter(|_| !self.c.is("[")) {
                Block::number(at, v)
            } else {
                Block::new(at, "get", json!({"NAME":t.s,"indices":self.indices()?}))
            }
        } else {
            return Err(at.syntax("숫자, 이름, 매개 또는 식이 필요합니다"));
        };
        Ok(self.src.push(b))
    }
}

fn alias(s: &str) -> &str {
    match s {
        "number" => "수",
        "input" => "입력",
        "memory" => "기억",
        "direction" => "방향",
        "group" => "입력묶음",
        "cell" => "칸읽기",
        "add" => "더하기",
        "sub" => "빼기",
        "scale" => "배",
        "mul" => "곱하기",
        "affine" => "가중합",
        "reglu" => "곱렐루",
        "min" => "최소",
        "max" => "최대",
        "abs" => "절댓값",
        "clamp" => "자르기",
        "div" => "나누기",
        "gt" => "크다",
        "ge" => "크거나같다",
        "eq" => "같다",
        "and" => "그리고",
        "or" => "또는",
        "not" => "아니다",
        "select" => "고르기",
        "round" => "비트반올림",
        "table" => "표",
        "get" => "꺼내기",
        "int" => "정수식",
        "call" => "호출",
        "all" => "여럿그리고",
        "any" => "여럿또는",
        "first" => "여럿처음참",
        "forall" => "모두참",
        "exists" => "하나라도참",
        "findfirst" => "처음참",
        "port" => "포트규격",
        "vector" => "값묶음",
        "lane" => "묶음칸",
        "arg" => "인자",
        "priority" => "첫번째참",
        "between" => "사이",
        "between_lt" => "사이미만",
        _ => s,
    }
}
fn key_alias(s: &str) -> &str {
    match s {
        "min" => "최소",
        "max" => "최대",
        "init" => "처음",
        "integer" => "정수",
        "grid" => "격자",
        "next" => "다음",
        "bias" => "편향",
        "eps" => "허용",
        "gate" => "문",
        "gatebias" => "문편향",
        "low" => "아래",
        "high" => "위",
        "by" => "곱",
        "rows" => "행",
        "cols" => "열",
        "count" => "개수",
        "index" => "번호",
        "manual" => "직접",
        _ => s,
    }
}

const DIRECT: &str = "직접 호출";

// 위치 인자, 되풀이 인자, 최소 개수, 허용하는 필드.
// N 이름, F 숫자, E 식, R 번호 식, T 가중 항, C 표 후보, Q 갈래, J 포트 규격.
fn signature(op: &str) -> Option<(&'static str, u8, usize, &'static str)> {
    Some(match op {
        "수" => ("F", 0, 1, ""),
        "입력" => ("N", 0, 1, "최소 최대 처음 정수 격자 없음 대신"),
        "기억" => ("N", 0, 1, "최소 최대 처음 정수 격자 다음 조건"),
        "기억묶음" => ("N", 0, 1, "개수 최소 최대 처음 정수 격자 리셋 리셋값"),
        "묶음다음" | "호출" => ("N", b'E', 1, ""),
        "갱신" => ("N", b'Q', 2, ""),
        "방향" => ("NFF", 0, 1, "개수 번호"),
        "입력묶음" => ("NFF", 0, 3, "최소 최대 처음 정수 없음 대신"),
        "칸읽기" => ("NRR", 0, 3, ""),
        "더하기" | "빼기" | "곱하기" | "최소" | "최대" => ("EE", 0, 2, ""),
        "배" => ("EF", 0, 1, "곱"),
        "나누기" => ("EF", 0, 1, "나눌수"),
        "절댓값" | "아니다" | "비트반올림" | "내림" => ("E", 0, 1, ""),
        "자르기" => ("EFF", 0, 1, "아래 위 의도"),
        "나눗셈" => ("EE", 0, 2, "아래 위"),
        "제곱근" => ("E", 0, 1, "아래 위"),
        "가중합" => ("", b'T', 0, "편향"),
        "곱렐루" => ("", b'T', 0, "편향 문 문편향"),
        "크다" | "크거나같다" | "같다" | "작다" | "작거나같다" | "다르다" => ("EE", 0, 2, "허용"),
        "고르기" | "사이" | "사이미만" => ("EEE", 0, 3, ""),
        "그리고" | "또는" => ("", b'E', 2, ""),
        "표" => ("E", b'C', 2, ""),
        "꺼내기" => ("NRR", 0, 1, ""),
        "정수식" => ("R", 0, 1, ""),
        "인자" => ("N", 0, 1, ""),
        "여럿그리고" | "여럿또는" | "여럿처음참" | "값묶음" | DIRECT => ("", b'E', 0, ""),
        "첫번째참" => ("", b'Q', 1, ""),
        "모두참" | "하나라도참" | "처음참" => ("NRRE", 0, 4, ""),
        "포트규격" => ("EJ", 0, 2, "직접"),
        "묶음칸" => ("EF", 0, 2, ""),
        _ => return None,
    })
}

#[derive(Default)]
struct Args {
    name: String,
    nums: Vec<f64>,
    ids: Vec<Id>,
    raw: Vec<String>,
    weights: Vec<f64>,
    gate: Vec<(f64, Id)>,
    cases: Vec<(Option<Id>, Id)>,
    kw: HashMap<String, Value>,
    order: Option<String>,
    spec: Value,
}

impl Args {
    fn n(&self, key: &str, default: f64) -> f64 {
        self.kw.get(key).and_then(Value::as_f64).unwrap_or(default)
    }
    fn opt(&self, i: usize, key: &str, default: f64) -> f64 {
        self.nums.get(i).copied().unwrap_or_else(|| self.n(key, default))
    }
    fn flag(&self, key: &str, default: bool) -> bool {
        self.kw.get(key).and_then(Value::as_bool).unwrap_or(default)
    }
    fn id(&self, key: &str) -> Option<Id> {
        self.kw.get(key)?.as_u64().map(|n| n as Id)
    }
    fn cell(&self, name: &str, lo: f64, hi: f64, group: bool) -> Value {
        json!({"NAME":name,"MIN":lo,"MAX":hi,"INITIAL":self.n("처음",0.),"INTEGER":self.flag("정수",group),"GRID":self.kw.get("격자")})
    }
    fn memory(&self, name: &str) -> Value {
        self.cell(
            name,
            self.n("최소", -(f32::MAX as f64)),
            self.n("최대", f32::MAX as f64),
            false,
        )
    }
}

impl Parser {
    fn term(&mut self) -> Result<(f64, Id)> {
        let minus = usize::from(self.c.is("-"));
        let w = if self.c.peek(minus).kind == Kind::Num && self.c.peek(minus + 1).s == "*" {
            let n = self.c.number()?;
            self.c.expect("*")?;
            n
        } else {
            1.
        };
        Ok((w, self.expr()?))
    }
    fn args(&mut self, op: &str) -> Result<Args> {
        let (pos, rest, min, keys) = signature(op).ok_or_else(|| self.c.here().at.syntax("알 수 없는 식입니다"))?;
        self.c.expect("(")?;
        let mut a = Args::default();
        let mut i = 0;
        if !self.c.is(")") {
            loop {
                let t = self.c.here().clone();
                if t.kind == Kind::Word && self.c.peek(1).s == "=" {
                    let key = key_alias(&t.s);
                    self.c.next();
                    self.c.expect("=")?;
                    if key == "순서" {
                        a.order = Some(self.c.name()?);
                    } else {
                        if !keys.split_whitespace().any(|k| k == key) {
                            return Err(t.at.syntax(format!("'{op}' 에 알 수 없는 키입니다 ({key})")));
                        }
                        if a.kw.contains_key(key) {
                            return Err(t.at.syntax(format!("키를 두 번 적었습니다 ({key})")));
                        }
                        let v = match key {
                            "정수" | "직접" | "의도" => {
                                let b = self.c.next();
                                if b.kind != Kind::Word {
                                    return Err(b.at.syntax("참 또는 거짓이 필요합니다"));
                                }
                                match b.s.as_str() {
                                    "참" | "TRUE" | "true" | "예" | "켬" => json!(true),
                                    "거짓" | "FALSE" | "false" | "아니오" | "끔" => json!(false),
                                    _ => return Err(b.at.syntax("참 또는 거짓이 필요합니다")),
                                }
                            }
                            "다음" | "조건" | "리셋" => json!(self.expr()?),
                            "리셋값" if self.c.is("[") => json!(self.numbers()?),
                            "대신" if op == "입력묶음" && self.c.is("[") => json!(self.numbers()?),
                            "문" => {
                                self.c.expect("[")?;
                                if !self.c.is("]") {
                                    loop {
                                        a.gate.push(self.term()?);
                                        if !self.c.eat(",") {
                                            break;
                                        }
                                    }
                                }
                                self.c.expect("]")?;
                                Value::Null
                            }
                            _ => json!(self.c.number()?),
                        };
                        a.kw.insert(key.into(), v);
                    }
                } else {
                    match pos.as_bytes().get(i).copied().unwrap_or(rest) {
                        b'N' => a.name = self.c.name()?,
                        b'F' => a.nums.push(self.c.number()?),
                        b'R' => a.raw.push(self.raw()?),
                        b'J' => a.spec = self.c.json()?,
                        b'C' if calc::generator(&self.c) => {
                            let Constant::List(list) = calc::constant(&mut self.c, &self.constants)? else {
                                return Err(t.at.syntax("표 후보 목록이 필요합니다"));
                            };
                            for &v in list.iter() {
                                a.ids.push(self.src.push(Block::number(t.at, v)));
                            }
                        }
                        b'E' | b'C' => a.ids.push(self.expr()?),
                        b'T' => {
                            let (w, id) = self.term()?;
                            a.weights.push(w);
                            a.ids.push(id);
                        }
                        b'Q' => {
                            if a.cases.last().is_some_and(|x| x.0.is_none()) {
                                return Err(t.at.syntax("조건 없는 기본값은 마지막에만 쓸 수 있습니다"));
                            }
                            let e = self.expr()?;
                            a.cases.push(if self.c.eat("->") {
                                (Some(e), self.expr()?)
                            } else {
                                (None, e)
                            });
                        }
                        _ => return Err(t.at.syntax(format!("'{op}' 인자가 너무 많습니다"))),
                    }
                    i += 1;
                }
                if !self.c.eat(",") {
                    break;
                }
            }
        }
        if i < min {
            return Err(self
                .c
                .here()
                .at
                .syntax(format!("'{op}' 인자가 {min}개 이상 필요합니다 ({i}개)")));
        }
        self.c.expect(")")?;
        Ok(a)
    }
    fn memory(&mut self, at: Pos, op: &str, a: Args, body: &mut Vec<Id>) -> Result<()> {
        let name = &a.name;
        if op == "갱신" {
            for (when, next) in a.cases {
                let mut b = Block::new(at, "update", json!({"NAME":name}));
                if let Some(id) = when {
                    b = b.input("WHEN", id);
                }
                body.push(self.src.push(b.input("NEXT", next)));
            }
        } else if op == "기억묶음" {
            let n = a.n("개수", 0.);
            if n.fract() != 0. || !(1.0..=10000.).contains(&n) {
                return Err(at.syntax("기억묶음 개수는 1..10000 정수여야 합니다"));
            }
            let n = n as usize;
            if self.groups.contains_key(name) {
                return Err(at.syntax("같은 기억묶음을 두 번 선언했습니다"));
            }
            let reset = a.id("리셋");
            let values = if let Some(v) = a.kw.get("리셋값").and_then(Value::as_array) {
                if reset.is_none() || v.len() != n {
                    return Err(at.syntax("리셋 식과 칸별 리셋값 개수를 확인하세요"));
                }
                v.iter().filter_map(Value::as_f64).collect()
            } else {
                vec![a.n("리셋값", a.n("처음", 0.)); n]
            };
            let mut cells = vec![];
            for i in 0..n {
                let fields = a.memory(&format!("{name}[{i}]"));
                let id = self.src.push(Block::new(at, "memory", fields.clone()));
                cells.push(fields);
                body.push(
                    self.src
                        .push(Block::new(at, "let", json!({"NAME":name,"indices":[i.to_string()]})).input("VALUE", id)),
                );
            }
            if let Some(id) = reset {
                body.push(
                    self.src
                        .push(Block::new(at, "let", json!({"NAME":format!("{name}.리셋")})).input("VALUE", id)),
                );
            }
            self.groups.insert(
                name.clone(),
                MemoryGroup {
                    cells,
                    reset: reset.map(|_| values),
                    connected: false,
                },
            );
        } else {
            let group = self
                .groups
                .get_mut(name)
                .ok_or_else(|| at.syntax(format!("선언하지 않은 기억묶음입니다 ({name})")))?;
            if group.connected || group.cells.len() != a.ids.len() {
                return Err(at.syntax("묶음다음의 중복이나 식 개수를 확인하세요"));
            }
            group.connected = true;
            for (i, mut id) in a.ids.into_iter().enumerate() {
                if let Some(values) = &group.reset {
                    let cond = self
                        .src
                        .push(Block::new(at, "get", json!({"NAME":format!("{name}.리셋")})));
                    let v = self.src.push(Block::number(at, values[i]));
                    id = self.src.push(select(at, cond, v, id));
                }
                body.push(
                    self.src
                        .push(Block::new(at, "memory", group.cells[i].clone()).input("NEXT", id)),
                );
            }
        }
        Ok(())
    }
    fn input(&mut self, at: Pos, group: bool, a: &Args) -> Result<Block> {
        let name = &a.name;
        let mut lo = a.n("최소", if group { -1. } else { 0. });
        let mut hi = a.n("최대", 1.);
        let missing = a.kw.contains_key("없음");
        if missing != a.kw.contains_key("대신") {
            return Err(at.syntax("없음과 대신은 같이 써야 합니다"));
        }
        let mut sentinel = None;
        if missing {
            let s = a.n("없음", 0.);
            let rule = |replacement: f64| {
                if lo <= s && s <= hi || replacement < lo || replacement > hi {
                    return Err(at.syntax("없음은 범위 밖, 대신은 범위 안이어야 합니다"));
                }
                Ok(Sentinel {
                    below: s < lo,
                    edge: if s < lo { lo } else { hi },
                    replacement,
                })
            };
            if let Some(values) = a.kw["대신"].as_array() {
                let (rows, cols) = (a.nums[0], a.nums[1]);
                if rows.fract() != 0. || cols.fract() != 0. || rows < 1. || cols < 1. || rows * cols > 10000. {
                    return Err(at.syntax("입력묶음 행과 열은 양의 정수이고 전체 칸 수는 10000 이하여야 합니다"));
                }
                let count = (rows * cols) as usize;
                if values.len() != count {
                    return Err(at.syntax(format!(
                        "입력묶음 대신 목록의 수({})가 칸 수({count})와 다릅니다",
                        values.len()
                    )));
                }
                let mut rules = Vec::with_capacity(count);
                for v in values {
                    let value = v.as_f64().ok_or_else(|| at.syntax("대신 값에는 숫자가 필요합니다"))?;
                    rules.push(rule(value)?);
                }
                self.src.cell_sentinels.insert(at, rules);
            } else if group {
                self.sentinels.insert(name.clone(), rule(a.n("대신", 0.))?);
            } else {
                sentinel = Some(rule(a.n("대신", 0.))?);
            }
            if group && self.read.contains(name) {
                return Err(at.syntax("없음과 대신이 있는 입력묶음을 칸읽기보다 먼저 선언하세요"));
            }
            lo = lo.min(s);
            hi = hi.max(s);
        }
        let mut fields = a.cell(name, lo, hi, group);
        if group {
            fields["ROWS"] = json!(a.nums[0]);
            fields["COLS"] = json!(a.nums[1]);
            return Ok(Block::new(at, "group", fields));
        }
        let cell = Block::new(at, "input", fields);
        if let Some(s) = sentinel {
            s.wrap(at, self.src.push(cell), |b| Ok(self.src.push(b)))
        } else {
            Ok(cell)
        }
    }
    fn build(&mut self, at: Pos, op: &str, a: &Args) -> Result<Block> {
        let name = &a.name;
        let v = &a.ids;
        let mode = match op {
            "더하기" => "add",
            "빼기" => "subtract",
            "곱하기" => "multiply",
            "최대" => "max",
            "최소" => "min",
            "배" => "scale",
            "절댓값" => "abs",
            "나누기" => "divide",
            "자르기" => "clamp",
            "가중합" => "affine",
            "곱렐루" => "reglu",
            "크다" | "작다" => ">",
            "크거나같다" | "작거나같다" => ">=",
            "같다" | "다르다" => "==",
            "아니다" => "not",
            "비트반올림" => "boolean",
            "사이" => "between",
            "사이미만" => "between_lt",
            "그리고" | "여럿그리고" | "모두참" => "and",
            "또는" | "여럿또는" | "하나라도참" => "or",
            "여럿처음참" | "처음참" => "first",
            _ => "",
        };
        Ok(match op {
            "수" => Block::number(at, a.nums[0]),
            "입력" | "입력묶음" => return self.input(at, op == "입력묶음", a),
            "기억" => {
                let mut b = Block::new(at, "memory", a.memory(name));
                if let Some(id) = a.id("조건") {
                    if a.id("다음").is_none() {
                        return Err(at.syntax("조건을 단 기억에는 다음값이 필요합니다"));
                    }
                    b = b.input("WHEN", id);
                }
                if let Some(id) = a.id("다음") {
                    b = b.input("NEXT", id);
                }
                b
            }
            "방향" => Block::new(
                at,
                "direction",
                json!({"NAME":name,"N":a.opt(0,"개수",4.),"INDEX":a.opt(1,"번호",0.)}),
            ),
            "칸읽기" => {
                self.read.insert(name.clone());
                let cell = Block::new(at, "cell", json!({"NAME":name,"I":a.raw[0],"J":a.raw[1]}));
                if let Some(&s) = self.sentinels.get(name) {
                    return s.wrap(at, self.src.push(cell), |b| Ok(self.src.push(b)));
                }
                cell
            }
            "더하기" | "빼기" | "곱하기" | "최소" | "최대" => binary(at, "arithmetic", mode, v[0], v[1]),
            "배" | "절댓값" | "나누기" | "자르기" => {
                let mut fields = json!({"MODE":mode});
                match op {
                    "배" => fields["SCALE"] = json!(a.opt(0, "곱", 1.)),
                    "나누기" => fields["DIVISOR"] = json!(a.opt(0, "나눌수", 2.)),
                    "자르기" => {
                        fields["LOW"] = json!(a.opt(0, "아래", 0.));
                        fields["HIGH"] = json!(a.opt(1, "위", 1.));
                    }
                    _ => (),
                }
                Block::new(at, "arithmetic", fields).input("A", v[0])
            }
            "가중합" | "곱렐루" => {
                let mut b = Block::new(
                    at,
                    "arithmetic",
                    json!({"MODE":mode,"BIAS":a.n("편향",0.),"GATE_BIAS":a.n("문편향",0.)}),
                );
                for (i, (&id, &w)) in v.iter().zip(&a.weights).enumerate() {
                    b.fields[format!("W{i}")] = json!(w);
                    b = b.input(format!("A{i}"), id);
                }
                for (i, &(w, id)) in a.gate.iter().enumerate() {
                    b.fields[format!("GW{i}")] = json!(w);
                    b = b.input(format!("G{i}"), id);
                }
                b
            }
            "크다" | "크거나같다" | "같다" | "작다" | "작거나같다" | "다르다" => {
                let i = usize::from(matches!(op, "작다" | "작거나같다"));
                let mut b = binary(at, "decision", mode, v[i], v[1 - i]);
                if let Some(e) = a.kw.get("허용") {
                    b.fields["EPSILON"] = e.clone();
                }
                if op == "다르다" {
                    Block::new(at, "decision", json!({"MODE":"not"})).input("A", self.src.push(b))
                } else {
                    b
                }
            }
            "아니다" | "비트반올림" => Block::new(at, "decision", json!({"MODE":mode})).input("A", v[0]),
            "고르기" => select(at, v[0], v[1], v[2]),
            "사이" | "사이미만" => binary(at, "decision", mode, v[0], v[1]).input("C", v[2]),
            "그리고" | "또는" if v.len() == 2 => binary(at, "decision", mode, v[0], v[1]),
            "그리고" | "또는" | "여럿그리고" | "여럿또는" | "여럿처음참" => {
                Block::new(at, "many", json!({"MODE":mode})).numbered(v)
            }
            "첫번째참" => {
                if a.cases.last().is_none_or(|x| x.0.is_some()) {
                    return Err(at.syntax("첫번째참의 마지막에는 기본값이 필요합니다"));
                }
                let mut ids = vec![];
                for &(cond, id) in &a.cases {
                    ids.extend(cond);
                    ids.push(id);
                }
                Block::new(at, "many", json!({"MODE":"priority"})).numbered(&ids)
            }
            "표" => Block::new(at, "table", json!({}))
                .input("INDEX", v[0])
                .numbered(&v[1..]),
            "꺼내기" => Block::new(at, "get", json!({"NAME":name,"indices":a.raw})),
            "정수식" => Block::new(at, "integer", json!({"EXPR":a.raw[0]})),
            "인자" => Block::new(at, "arg", json!({"NAME":name})),
            "호출" | DIRECT => {
                Block::new(at, "call", json!({"NAME":self.libs.get(name).unwrap_or(name)})).numbered(v)
            }
            "모두참" | "하나라도참" | "처음참" => {
                Block::new(at, "fold", json!({"MODE":mode,"VAR":name,"A":a.raw[0],"B":a.raw[1]})).input("VALUE", v[0])
            }
            "포트규격" => {
                Block::new(at, "port", json!({"SPEC":a.spec,"MANUAL":a.flag("직접",false)})).input("VALUE", v[0])
            }
            "값묶음" => Block::new(at, "vector", json!({})).numbered(v),
            "묶음칸" => Block::new(at, "lane", json!({"INDEX":a.nums[0]})).input("VALUE", v[0]),
            "내림" => math::floor(&mut self.src, at, v[0]),
            "제곱근" | "나눗셈" => {
                let (lo, hi) = if op == "제곱근" {
                    (a.n("아래", 0.0625), a.n("위", 4096.))
                } else {
                    (a.n("아래", 0.), a.n("위", 0.))
                };
                return math::newton(&mut self.src, at, v, lo, hi);
            }
            _ => return Err(at.syntax("알 수 없는 식입니다")),
        })
    }
}
