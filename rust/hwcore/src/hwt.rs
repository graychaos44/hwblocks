//! 글 회로를 읽고 이름과 반복을 펼쳐 기존 컴파일러에 넘긴다.
use crate::jsnum::{f, js_str};
use crate::{HwError, Program};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

mod calc;
mod circuit;
mod expand;
mod library;
mod math;
mod parse;

type Result<T> = std::result::Result<T, HwError>;
type Id = usize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
struct Pos(usize, usize);

impl Pos {
    fn error(self, kind: &str, msg: impl std::fmt::Display) -> HwError {
        HwError::Format(format!("{kind} {}:{} {msg}", self.0, self.1))
    }
    fn syntax(self, msg: impl std::fmt::Display) -> HwError {
        self.error("문법", msg)
    }
    fn compile(self, msg: impl std::fmt::Display) -> HwError {
        self.error("컴파일", msg)
    }
}

// 입력을 펼치는 순서와 부품을 만드는 순서가 다르다. 키를 정렬하지 않고 원래 순서를 보관한다.
#[derive(Clone, Debug)]
struct Block {
    at: Pos,
    kind: String,
    fields: Value,
    inputs: Vec<(String, Id)>,
    body: Vec<Id>,
}

impl Block {
    fn new(at: Pos, kind: &str, fields: Value) -> Self {
        Self {
            at,
            kind: kind.into(),
            fields,
            inputs: vec![],
            body: vec![],
        }
    }
    fn number(at: Pos, n: f64) -> Self {
        Self::new(at, "number", json!({"VALUE":n}))
    }
    fn input(mut self, key: impl Into<String>, id: Id) -> Self {
        self.inputs.push((key.into(), id));
        self
    }
    fn numbered(mut self, ids: &[Id]) -> Self {
        for (i, id) in ids.iter().enumerate() {
            self.inputs.push((format!("V{i}"), *id));
        }
        self
    }
    fn find(&self, key: &str) -> Option<Id> {
        self.inputs.iter().find(|(k, _)| k == key).map(|x| x.1)
    }
    fn child(&self, key: &str) -> Result<Id> {
        self.find(key)
            .ok_or_else(|| self.at.compile(format!("비어 있는 값 연결입니다 ({key})")))
    }
    fn text(&self, key: &str) -> &str {
        self.fields[key].as_str().unwrap_or_default()
    }
    fn name(&self) -> &str {
        self.text("NAME")
    }
    fn mode(&self) -> &str {
        self.text("MODE")
    }
    fn num(&self, key: &str) -> f64 {
        let v = &self.fields[key];
        v.as_f64().or_else(|| v.as_str()?.parse().ok()).unwrap_or(0.)
    }
    fn flag(&self, key: &str) -> bool {
        self.fields[key] == true || self.text(key) == "TRUE"
    }
}

#[derive(Clone, Copy)]
struct Sentinel {
    below: bool,
    edge: f64,
    replacement: f64,
}

impl Sentinel {
    // 한 값은 읽을 때, 칸별 목록은 행과 열을 펼칠 때 같은 식으로 바꾼다.
    fn wrap(self, at: Pos, mut x: Id, mut push: impl FnMut(Block) -> Result<Id>) -> Result<Block> {
        if self.replacement != self.edge {
            let edge = push(Block::number(at, self.edge))?;
            let (a, b) = if self.below { (edge, x) } else { (x, edge) };
            let cond = push(binary(at, "decision", ">", a, b))?;
            let yes = push(Block::number(at, self.replacement))?;
            x = push(select(at, cond, yes, x))?;
        }
        let edge = push(Block::number(at, self.edge))?;
        let mode = if self.below { "max" } else { "min" };
        Ok(binary(at, "arithmetic", mode, x, edge))
    }
}

#[derive(Default)]
struct Source {
    blocks: Vec<Block>,
    // 호출하지 않은 함수에 같은 이름의 묶음이 있어도 실제로 펼친 선언의 목록만 쓴다.
    cell_sentinels: HashMap<Pos, Vec<Sentinel>>,
    top: Vec<Id>,
    funcs: HashMap<String, Id>,
    ticks: Vec<Value>,
    tick_lines: Vec<usize>,
    learned: Value,
}

impl Source {
    fn push(&mut self, block: Block) -> Id {
        let id = self.blocks.len();
        self.blocks.push(block);
        id
    }
    fn define(&mut self, def: Block) -> Result<()> {
        let name = def.name().to_owned();
        if name.trim().is_empty() {
            return Err(def.at.compile("함수 이름을 넣어 주세요"));
        }
        if let Some(&old) = self.funcs.get(&name) {
            let lib = def.text("libraryId");
            if !lib.is_empty() && self.blocks[old].text("libraryId") == lib && self.same(old, &def) {
                return Ok(());
            }
            return Err(def.at.compile(format!("같은 함수 이름을 두 번 정했습니다 ({name})")));
        }
        let id = self.push(def);
        self.funcs.insert(name, id);
        Ok(())
    }
    fn same(&self, id: Id, other: &Block) -> bool {
        let mut todo = vec![(id, other)];
        while let Some((i, b)) = todo.pop() {
            let a = &self.blocks[i];
            if a.kind != b.kind
                || a.fields != b.fields
                || a.body.len() != b.body.len()
                || a.inputs.len() != b.inputs.len()
            {
                return false;
            }
            for ((k, x), (l, y)) in a.inputs.iter().zip(&b.inputs) {
                if k != l {
                    return false;
                }
                todo.push((*x, &self.blocks[*y]));
            }
            for (&x, &y) in a.body.iter().zip(&b.body) {
                todo.push((x, &self.blocks[y]));
            }
        }
        true
    }
}

/// 컴파일러에 넘길 회로와 원문에서 각 틱이 시작한 줄.
#[derive(Debug)]
pub struct Hwt {
    pub circuit: Value,
    pub tick_lines: Vec<usize>,
    pub program: Program,
}

/// 글 회로를 읽는다. 부품 정의는 저장소의 라이브러리에서 사용한 것만 읽는다.
pub fn parse_hwt(text: &str) -> Result<Hwt> {
    parse_hwt_with_knobs(text, &HashMap::new())
}

/// 손잡이만 지정한 값으로 바꿔 읽는다. 기본값과 지정값 모두 범위를 검사한다.
pub fn parse_hwt_with_knobs(text: &str, knobs: &HashMap<String, f64>) -> Result<Hwt> {
    let src = parse::parse(text, knobs)?;
    let blocks = expand::expand(&src)?;
    let (circuit, program) = circuit::build(&blocks, src.ticks, src.learned)?;
    Ok(Hwt {
        circuit,
        program,
        tick_lines: src.tick_lines,
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Word,
    Str,
    Num,
    Json,
    Sym,
    End,
}

#[derive(Clone, Debug)]
struct Token {
    kind: Kind,
    s: String,
    at: Pos,
}

fn lex(text: &str) -> Result<Vec<Token>> {
    let mut tokens = Vec::new();
    let mut open = Vec::new();
    let mut iter = text.char_indices().peekable();
    let mut line = 1;
    let mut col = 1;
    while let Some((i, c)) = iter.next() {
        let at = Pos(line, col);
        let mut kind = Kind::Sym;
        match c {
            '\n' => {
                line += 1;
                col = 1;
                if open.is_empty() {
                    tokens.push(Token {
                        kind,
                        s: "\n".into(),
                        at,
                    });
                }
                continue;
            }
            ' ' | '\t' | '\r' => {
                col += 1;
                continue;
            }
            '#' => {
                while iter.next_if(|&(_, v)| v != '\n').is_some() {}
                continue;
            }
            '"' | '{' => {
                kind = if c == '"' { Kind::Str } else { Kind::Json };
                let mut quoted = c == '"';
                let mut escaped = false;
                let mut depth = usize::from(!quoted);
                loop {
                    let (_, v) = iter
                        .next()
                        .ok_or_else(|| at.syntax(format!("닫히지 않은 '{c}' 입니다")))?;
                    if quoted {
                        if v == '\n' {
                            return Err(at.syntax("문자열의 닫는 따옴표가 필요합니다"));
                        }
                        if escaped {
                            escaped = false;
                        } else if v == '\\' {
                            escaped = true;
                        } else if v == '"' {
                            quoted = false;
                        }
                    } else {
                        match v {
                            '"' => quoted = true,
                            '{' | '[' => {
                                depth += 1;
                                if depth > 100 {
                                    return Err(at.syntax("JSON이 너무 깊습니다"));
                                }
                            }
                            '}' | ']' => depth -= 1,
                            _ => {}
                        }
                    }
                    if !quoted && depth == 0 {
                        break;
                    }
                }
            }
            '(' | '[' => {
                if open.len() >= 200 {
                    return Err(at.syntax("괄호가 너무 깊습니다"));
                }
                open.push((c, at));
            }
            ')' | ']' => match open.pop() {
                Some(('(', _)) if c == ')' => (),
                Some(('[', _)) if c == ']' => (),
                _ => return Err(at.syntax(format!("짝이 맞지 않는 '{c}' 입니다"))),
            },
            '0'..='9' => {
                kind = Kind::Num;
                while iter.next_if(|&(_, v)| v.is_ascii_digit()).is_some() {}
                if iter
                    .peek()
                    .is_some_and(|&(j, v)| v == '.' && text.as_bytes().get(j + 1).is_some_and(u8::is_ascii_digit))
                {
                    iter.next();
                    while iter.next_if(|&(_, v)| v.is_ascii_digit()).is_some() {}
                }
                if iter.next_if(|&(_, v)| matches!(v, 'e' | 'E')).is_some() {
                    iter.next_if(|&(_, v)| matches!(v, '+' | '-'));
                    while iter.next_if(|&(_, v)| v.is_ascii_digit()).is_some() {}
                }
            }
            _ if c == '_' || c.is_alphabetic() => {
                kind = Kind::Word;
                while iter.next_if(|&(_, v)| v == '_' || v.is_alphanumeric()).is_some() {}
            }
            _ => {
                iter.next_if(|&(_, v)| matches!((c, v), ('.', '.') | ('-', '>') | ('<' | '>' | '=' | '!', '=')));
            }
        }
        let end = iter.peek().map_or(text.len(), |x| x.0);
        let raw = &text[i..end];
        for ch in raw.chars() {
            if ch == '\n' {
                line += 1;
                col = 1;
            } else {
                col += ch.len_utf16();
            }
        }
        let s = if kind == Kind::Str {
            serde_json::from_str::<String>(raw).map_err(|_| at.syntax("문자열 표기가 잘못됐습니다"))?
        } else {
            raw.to_string()
        };
        tokens.push(Token { kind, s, at });
    }
    if let Some((c, at)) = open.last() {
        return Err(at.syntax(format!("닫히지 않은 '{c}' 입니다")));
    }
    tokens.push(Token {
        kind: Kind::End,
        s: String::new(),
        at: Pos(line, col),
    });
    Ok(tokens)
}

struct Cursor {
    tokens: Vec<Token>,
    i: usize,
}

impl Cursor {
    fn new(text: &str) -> Result<Self> {
        Ok(Self {
            tokens: lex(text)?,
            i: 0,
        })
    }
    fn peek(&self, n: usize) -> &Token {
        &self.tokens[(self.i + n).min(self.tokens.len() - 1)]
    }
    fn here(&self) -> &Token {
        self.peek(0)
    }
    fn next(&mut self) -> Token {
        let t = self.here().clone();
        if t.kind != Kind::End {
            self.i += 1;
        }
        t
    }
    fn is(&self, s: &str) -> bool {
        self.here().kind == Kind::Sym && self.here().s == s
    }
    fn eat(&mut self, s: &str) -> bool {
        if !self.is(s) {
            return false;
        }
        self.i += 1;
        true
    }
    fn expect(&mut self, s: &str) -> Result<()> {
        if self.eat(s) {
            Ok(())
        } else {
            Err(self.here().at.syntax(format!("'{s}' 가 필요합니다")))
        }
    }
    fn number(&mut self) -> Result<f64> {
        let minus = self.eat("-");
        let t = self.next();
        let v =
            t.s.parse::<f64>()
                .ok()
                .filter(|v| t.kind == Kind::Num && v.is_finite())
                .ok_or_else(|| t.at.syntax("유한한 숫자가 필요합니다"))?;
        Ok(if minus { -v } else { v })
    }
    fn name(&mut self) -> Result<String> {
        if self.here().kind == Kind::Num || self.is("-") {
            return Ok(js_str(Some(&json!(self.number()?))));
        }
        let t = self.next();
        if matches!(t.kind, Kind::Word | Kind::Str) {
            Ok(t.s)
        } else {
            Err(t.at.syntax("이름이 필요합니다"))
        }
    }
    fn json(&mut self) -> Result<Value> {
        let t = self.next();
        if t.kind != Kind::Json {
            return Err(t.at.syntax("JSON 객체가 필요합니다"));
        }
        crate::parse_json(t.s.as_bytes()).map_err(|e| t.at.syntax(format!("JSON 문법 오류 ({e})")))
    }
}

fn integer(n: f64, at: Pos) -> Result<i64> {
    if n.fract() != 0. || n.abs() > 9007199254740991. {
        Err(at.compile("안전한 정수가 필요합니다"))
    } else {
        Ok(n as i64)
    }
}

fn binary(at: Pos, kind: &str, mode: &str, a: Id, b: Id) -> Block {
    Block::new(at, kind, json!({"MODE":mode})).input("A", a).input("B", b)
}

fn select(at: Pos, c: Id, a: Id, b: Id) -> Block {
    Block::new(at, "decision", json!({"MODE":"select"}))
        .input("C", c)
        .input("A", a)
        .input("B", b)
}

impl Hwt {
    /// 컴파일한 f32 비트를 그대로 저장하고, 저장한 바이트를 다시 읽어 틱마다 대조한다.
    pub fn export_hwc(&self, ticks: &[Value]) -> Result<Vec<u8>> {
        let bytes = crate::export_hwc(&self.program);
        let saved = crate::Circuit::from_bytes(&bytes).map_err(|e| Pos(1, 1).error("내보내기", e))?;
        let cells = self.program.cells.iter().map(|c| (&c.name, (c.initial as f32).to_bits()));
        if saved.cells.iter().map(|c| (&c.name, c.initial.to_bits())).ne(cells)
            || saved.outputs.iter().map(|o| &o.name).ne(self.program.outputs.iter().map(|o| &o.0))
        {
            return Err(Pos(1, 1).error("내보내기", "저장한 회로의 칸 이름·처음값 또는 출력 이름이 다릅니다"));
        }
        let mut direct = crate::ProgramRunner::new(&self.program);
        let mut replay = crate::Runner::new(&saved);
        let inputs = saved.input_cells();
        let mut row = vec![None; inputs.len()];
        let empty = json!({});
        let same_bits = |x: &[f32], y: &[f32]| x.iter().map(|v| v.to_bits()).eq(y.iter().map(|v| v.to_bits()));
        for i in 0..ticks.len().max(1) {
            let pos = Pos(self.tick_lines.get(i).copied().unwrap_or(1), 1);
            let tick = ticks.get(i).unwrap_or(&empty);
            direct.advance(tick).map_err(|e| pos.error("실행", e))?;
            // 입력이 생략된 칸은 두 실행기가 각자 직전 값을 유지한다.
            for (slot, &cell) in row.iter_mut().zip(&inputs) {
                let supplied = tick.is_array() || tick.get(&saved.cells[cell].name).is_some();
                *slot = supplied.then(|| direct.cells()[cell]);
            }
            replay.advance(&row).map_err(|e| pos.error("내보내기", e))?;
            if !same_bits(direct.cells(), replay.cells())
                || !same_bits(direct.next_cells(), replay.next_cells())
                || (0..direct.output_count()).any(|j| direct.output(j).to_bits() != replay.output(j).to_bits())
            {
                return Err(pos.error("내보내기", format!("저장한 회로의 {}번째 틱 비트가 다릅니다", i + 1)));
            }
        }
        Ok(bytes)
    }
}
