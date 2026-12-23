//! JSON text -> `serde_json::Value`, the way `JSON.parse` reads it, without recursion (any nesting depth) and
//! with JavaScript number semantics: `1e999` is Infinity (kept as a Number whose text parses to Infinity),
//! `-0` is negative zero, `1e-46` is 0. Strings are Unicode; a lone surrogate escape becomes U+FFFD.
use serde_json::{Map, Number, Value};

enum Frame {
    Arr(Vec<Value>),
    Obj(Map<String, Value>, String),
}

struct P<'a> {
    s: &'a [u8],
    p: usize,
}

impl<'a> P<'a> {
    fn ws(&mut self) {
        while self.p < self.s.len() && matches!(self.s[self.p], b' ' | b'\t' | b'\n' | b'\r') {
            self.p += 1;
        }
    }
    fn err<T>(&self, m: &str) -> Result<T, String> {
        Err(format!("{m} at position {}", self.p))
    }
    fn hex4(&mut self) -> Result<u32, String> {
        if self.p + 4 > self.s.len() {
            return self.err("bad \\u escape");
        }
        let mut v = 0u32;
        for k in 0..4 {
            let d = match self.s[self.p + k] {
                c @ b'0'..=b'9' => c - b'0',
                c @ b'a'..=b'f' => c - b'a' + 10,
                c @ b'A'..=b'F' => c - b'A' + 10,
                _ => return self.err("bad \\u escape"),
            };
            v = v * 16 + d as u32;
        }
        self.p += 4;
        Ok(v)
    }
    /// after the opening quote
    fn string(&mut self) -> Result<String, String> {
        let mut out: Vec<u8> = Vec::new();
        loop {
            if self.p >= self.s.len() {
                return self.err("unterminated string");
            }
            let c = self.s[self.p];
            match c {
                b'"' => {
                    self.p += 1;
                    return String::from_utf8(out).map_err(|_| "invalid utf-8 in string".to_string());
                }
                0..=0x1f => return self.err("control character in string"),
                b'\\' => {
                    self.p += 1;
                    if self.p >= self.s.len() {
                        return self.err("unterminated escape");
                    }
                    let e = self.s[self.p];
                    self.p += 1;
                    match e {
                        b'"' => out.push(b'"'),
                        b'\\' => out.push(b'\\'),
                        b'/' => out.push(b'/'),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'n' => out.push(b'\n'),
                        b'r' => out.push(b'\r'),
                        b't' => out.push(b'\t'),
                        b'u' => {
                            let mut cp = self.hex4()?;
                            if (0xD800..0xDC00).contains(&cp) && self.s.get(self.p) == Some(&b'\\') && self.s.get(self.p + 1) == Some(&b'u') {
                                let save = self.p;
                                self.p += 2;
                                let lo = self.hex4()?;
                                if (0xDC00..0xE000).contains(&lo) {
                                    cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                                } else {
                                    self.p = save;
                                }
                            }
                            let ch = char::from_u32(cp).unwrap_or('\u{FFFD}');
                            let mut buf = [0u8; 4];
                            out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                        }
                        _ => return self.err("bad escape"),
                    }
                }
                _ => {
                    out.push(c);
                    self.p += 1;
                }
            }
        }
    }
    fn number(&mut self) -> Result<Value, String> {
        let start = self.p;
        let s = self.s;
        let mut p = self.p;
        if s.get(p) == Some(&b'-') {
            p += 1;
        }
        match s.get(p) {
            Some(b'0') => p += 1,
            Some(b'1'..=b'9') => {
                while matches!(s.get(p), Some(b'0'..=b'9')) {
                    p += 1;
                }
            }
            _ => return self.err("bad number"),
        }
        let mut plain = true;
        if s.get(p) == Some(&b'.') {
            plain = false;
            p += 1;
            if !matches!(s.get(p), Some(b'0'..=b'9')) {
                self.p = p;
                return self.err("bad number");
            }
            while matches!(s.get(p), Some(b'0'..=b'9')) {
                p += 1;
            }
        }
        if matches!(s.get(p), Some(b'e') | Some(b'E')) {
            plain = false;
            p += 1;
            if matches!(s.get(p), Some(b'+') | Some(b'-')) {
                p += 1;
            }
            if !matches!(s.get(p), Some(b'0'..=b'9')) {
                self.p = p;
                return self.err("bad number");
            }
            while matches!(s.get(p), Some(b'0'..=b'9')) {
                p += 1;
            }
        }
        self.p = p;
        let text = std::str::from_utf8(&s[start..p]).map_err(|_| "bad number".to_string())?;
        if plain && text != "-0" && p - start <= 18 {
            if let Ok(i) = text.parse::<i64>() {
                return Ok(Value::Number(Number::from(i)));
            }
        }
        let x: f64 = text.parse().map_err(|_| "bad number".to_string())?;
        match Number::from_f64(x) {
            Some(n) => Ok(Value::Number(n)),
            // Infinity: the Number keeps the text (serde_json `arbitrary_precision`); nf64() reads it as Infinity
            None => serde_json::from_str::<Number>(text).map(Value::Number).map_err(|e| e.to_string()),
        }
    }
}

pub fn parse(bytes: &[u8]) -> Result<Value, String> {
    parse_with(bytes, |_, _, _| {})
}

// 라이브러리 블록은 입력 키가 적힌 순서도 보존해야 한다.
pub(crate) fn parse_with(bytes: &[u8], mut entry: impl FnMut(&mut Map<String, Value>, &str, &Value)) -> Result<Value, String> {
    let mut ps = P { s: bytes, p: 0 };
    let mut stack: Vec<Frame> = Vec::new();
    loop {
        ps.ws();
        let mut v = match ps.s.get(ps.p) {
            None => return ps.err("unexpected end"),
            Some(b'{') => {
                ps.p += 1;
                ps.ws();
                if ps.s.get(ps.p) == Some(&b'}') {
                    ps.p += 1;
                    Value::Object(Map::new())
                } else {
                    if ps.s.get(ps.p) != Some(&b'"') {
                        return ps.err("expected a property name");
                    }
                    ps.p += 1;
                    let k = ps.string()?;
                    ps.ws();
                    if ps.s.get(ps.p) != Some(&b':') {
                        return ps.err("expected ':'");
                    }
                    ps.p += 1;
                    stack.push(Frame::Obj(Map::new(), k));
                    continue;
                }
            }
            Some(b'[') => {
                ps.p += 1;
                ps.ws();
                if ps.s.get(ps.p) == Some(&b']') {
                    ps.p += 1;
                    Value::Array(Vec::new())
                } else {
                    stack.push(Frame::Arr(Vec::new()));
                    continue;
                }
            }
            Some(b'"') => {
                ps.p += 1;
                Value::String(ps.string()?)
            }
            Some(b't') if ps.s[ps.p..].starts_with(b"true") => {
                ps.p += 4;
                Value::Bool(true)
            }
            Some(b'f') if ps.s[ps.p..].starts_with(b"false") => {
                ps.p += 5;
                Value::Bool(false)
            }
            Some(b'n') if ps.s[ps.p..].starts_with(b"null") => {
                ps.p += 4;
                Value::Null
            }
            Some(b'-') | Some(b'0'..=b'9') => ps.number()?,
            Some(_) => return ps.err("unexpected token"),
        };
        // attach the finished value to its parent; closing a container finishes that container in turn
        loop {
            match stack.pop() {
                None => {
                    ps.ws();
                    if ps.p != ps.s.len() {
                        return ps.err("unexpected data after the value");
                    }
                    return Ok(v);
                }
                Some(Frame::Arr(mut a)) => {
                    a.push(v);
                    ps.ws();
                    match ps.s.get(ps.p) {
                        Some(b',') => {
                            ps.p += 1;
                            stack.push(Frame::Arr(a));
                            break;
                        }
                        Some(b']') => {
                            ps.p += 1;
                            v = Value::Array(a);
                        }
                        _ => return ps.err("expected ',' or ']'"),
                    }
                }
                Some(Frame::Obj(mut m, k)) => {
                    entry(&mut m, &k, &v);
                    m.insert(k, v);
                    ps.ws();
                    match ps.s.get(ps.p) {
                        Some(b',') => {
                            ps.p += 1;
                            ps.ws();
                            if ps.s.get(ps.p) != Some(&b'"') {
                                return ps.err("expected a property name");
                            }
                            ps.p += 1;
                            let k2 = ps.string()?;
                            ps.ws();
                            if ps.s.get(ps.p) != Some(&b':') {
                                return ps.err("expected ':'");
                            }
                            ps.p += 1;
                            stack.push(Frame::Obj(m, k2));
                            break;
                        }
                        Some(b'}') => {
                            ps.p += 1;
                            v = Value::Object(m);
                        }
                        _ => return ps.err("expected ',' or '}'"),
                    }
                }
            }
        }
    }
}

/// Dropping a deeply nested `Value` recurses; leak it instead (the process is about to exit).
pub fn forget(v: Value) {
    std::mem::forget(v);
}
