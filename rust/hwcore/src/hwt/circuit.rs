//! 펼친 블록을 회로의 칸, 부품, 출력으로 바꾼다.
use super::*;
use crate::compile::{infer_ranges, low_power};
use crate::jsnum::{log2_is_integer, pow2};

#[derive(Clone)]
enum Wire {
    Single(String),
    Bundle(Vec<String>, bool),
}
use Wire::{Bundle, Single};

impl Wire {
    fn scalar(&self, at: Pos) -> Result<&str> {
        match self {
            Single(s) => Ok(s),
            Bundle(..) => Err(at.compile("숫자 연결에는 묶음을 바로 넣을 수 없습니다")),
        }
    }
}

#[derive(Clone, Copy)]
struct Spec {
    kind: &'static str,
    lo: f64,
    hi: f64,
    grid: f64,
    n: usize,
}
const BOOL: Spec = Spec {
    kind: "bool",
    lo: 0.,
    hi: 1.,
    grid: 1.,
    n: 0,
};
impl Spec {
    fn range(lo: f64, hi: f64, grid: f64) -> Self {
        let kind = if grid < 1. {
            "real"
        } else if lo >= 0. && hi <= 1. {
            "bool"
        } else {
            "int"
        };
        Self {
            kind,
            lo,
            hi,
            grid,
            n: 0,
        }
    }
    fn target(v: &Value, at: Pos) -> Result<Self> {
        let kind = match v["kind"].as_str() {
            Some("bool") => "bool",
            Some("int") => "int",
            Some("real") => "real",
            Some("index") => "index",
            Some("onehot") => "onehot",
            _ => return Err(at.compile("포트 종류를 확인하세요")),
        };
        let mut s = Self {
            kind,
            lo: 0.,
            hi: 1.,
            grid: 1.,
            n: 0,
        };
        if matches!(kind, "index" | "onehot") {
            let n = v["n"].as_f64().unwrap_or(0.);
            if n.fract() != 0. || !(1.0..=100.).contains(&n) {
                return Err(at.compile("번호와 원핫 개수는 1..100 정수여야 합니다"));
            }
            s.n = n as usize;
            s.hi = n - 1.;
        }
        if matches!(kind, "int" | "real") {
            s.lo = f(v["min"].as_f64().unwrap_or(f64::NAN));
            s.hi = f(v["max"].as_f64().unwrap_or(f64::NAN));
            s.grid = v["grid"].as_f64().unwrap_or(0.);
        } else {
            s.lo = v["min"].as_f64().unwrap_or(s.lo);
            s.hi = v["max"].as_f64().unwrap_or(s.hi);
        }
        if !s.lo.is_finite()
            || !s.hi.is_finite()
            || s.lo > s.hi
            || kind == "int" && (s.lo.fract() != 0. || s.hi.fract() != 0.)
        {
            return Err(at.compile("포트의 아래와 위를 확인하세요"));
        }
        if let Some(x) = v.get("threshold") {
            integer(x.as_f64().unwrap_or(f64::NAN), at).map_err(|_| at.compile("문턱은 안전한 정수여야 합니다"))?;
        }
        Ok(s)
    }
    fn compatible(&self, t: Self) -> bool {
        if t.kind == "onehot" {
            return self.kind == "onehot" && self.n == t.n;
        }
        if matches!(self.kind, "onehot" | "vector") {
            return false;
        }
        let (lo, hi) = if matches!(self.kind, "int" | "real") {
            (f(self.lo), f(self.hi))
        } else {
            (self.lo, self.hi)
        };
        lo >= t.lo && hi <= t.hi && (t.kind == "real" || self.grid >= 1.)
    }
    fn value(&self) -> Value {
        if matches!(self.kind, "onehot" | "vector") {
            return json!({"kind":self.kind,"n":self.n});
        }
        let mut v = json!({"kind":self.kind,"min":self.lo,"max":self.hi,"grid":(self.grid!=0.).then_some(self.grid)});
        if self.kind == "index" {
            v["n"] = json!(self.n);
        }
        v
    }
}

struct Builder<'a> {
    nodes: &'a [Block],
    cache: Vec<Option<Wire>>,
    parts: Vec<Value>,
    cells: Vec<Value>,
    sources: HashMap<String, usize>,
    onehot: Vec<Value>,
    adapters: Vec<Value>,
    known: HashMap<String, Spec>,
}

fn part_number(id: &str) -> Option<usize> {
    id.strip_prefix('p')?.parse().ok()
}
fn block_id(i: Id) -> String {
    format!("expanded{i}")
}
fn at_error(nodes: &[Block], at: Pos, e: crate::CompileError) -> HwError {
    let b = e
        .block_id
        .as_ref()
        .and_then(Value::as_str)
        .and_then(|s| s.strip_prefix("expanded"))
        .and_then(|v| v.parse::<Id>().ok())
        .and_then(|i| nodes.get(i));
    b.map_or(at, |b| b.at).compile(e.message)
}

impl Builder<'_> {
    fn add(&mut self, mut p: Value) -> String {
        let id = format!("p{}", self.parts.len());
        match p["op"].as_str() {
            Some("compare" | "boolean" | "and" | "or" | "not") => {
                self.known.insert(id.clone(), BOOL);
            }
            Some("constant") => {
                let x = p["value"].as_f64().unwrap_or(0.);
                let is_int = x.fract() == 0.;
                self.known.insert(
                    id.clone(),
                    Spec {
                        kind: if is_int { "int" } else { "real" },
                        lo: x,
                        hi: x,
                        grid: if is_int { 1. } else { 0. },
                        n: 0,
                    },
                );
            }
            _ => (),
        }
        p["id"] = json!(id);
        self.parts.push(p);
        id
    }

    //  목표 선에서 거슬러 닿는 부품만 접는다. 기억 칸은 현재 값만 사용한다.
    fn spec(&mut self, w: &Wire, at: Pos) -> Result<Spec> {
        let id = match w {
            Bundle(v, hot) => {
                return Ok(Spec {
                    kind: if *hot { "onehot" } else { "vector" },
                    n: v.len(),
                    ..BOOL
                })
            }
            Single(s) => s,
        };
        if let Some(s) = self.known.get(id) {
            return Ok(*s);
        }
        fn collect(v: &Value, todo: &mut Vec<usize>) {
            match v {
                Value::String(s) => todo.extend(part_number(s)),
                Value::Array(list) => {
                    for x in list {
                        collect(x, todo);
                    }
                }
                Value::Object(obj) => {
                    for x in obj.values() {
                        collect(x, todo);
                    }
                }
                _ => (),
            }
        }
        let mut want = std::collections::BTreeSet::new();
        let mut todo = vec![];
        todo.extend(part_number(id));
        while let Some(i) = todo.pop() {
            if want.insert(i) {
                collect(&self.parts[i], &mut todo);
            }
        }
        let mut doc = json!({"version":1,"outputs":[]});
        doc["parts"] = Value::Array(want.iter().map(|&i| self.parts[i].clone()).collect());
        doc["cells"] = Value::Array(
            self.cells
                .iter()
                .filter_map(|c| {
                    if !want.contains(&part_number(c["id"].as_str()?)?) {
                        return None;
                    }
                    let mut cell = c.clone();
                    if cell["policy"] == 3 {
                        cell["next"] = cell["id"].clone();
                    }
                    Some(cell)
                })
                .collect(),
        );
        let ranges = infer_ranges(&doc).map_err(|e| at_error(self.nodes, at, e))?;
        for (p, (lo, hi, grid)) in ranges {
            if p.starts_with('p') {
                self.known
                    .entry(p)
                    .or_insert_with(|| Spec::range(lo, hi, grid.unwrap_or(0.)));
            }
        }
        self.known
            .get(id)
            .copied()
            .ok_or_else(|| at.compile("선의 범위를 확인할 수 없습니다"))
    }
    fn adapt(&mut self, w: Wire, target: &Value, i: Id, assert_only: bool, manual: bool) -> Result<Wire> {
        let at = self.nodes[i].at;
        let t = Spec::target(target, at)?;
        let s = self.spec(&w, at)?;
        let map = target["map"] == true;
        let threshold = target["threshold"].as_f64();
        if s.compatible(t) && (assert_only || !map && threshold.is_none()) {
            return Ok(w);
        }
        if assert_only {
            return Err(at.compile("함수 결과가 선언한 출력 규격과 다릅니다"));
        }
        let (result, kind) = match &w {
            Bundle(v, true) if matches!(t.kind, "index" | "int") && t.lo <= 0. && t.hi >= s.n as f64 - 1. => {
                let terms: Vec<_> = v.iter().enumerate().map(|(i, x)| json!([x, i])).collect();
                let p = self.add(json!({"op":"affine","terms":terms,"bias":0}));
                self.known.insert(
                    p.clone(),
                    Spec {
                        kind: "index",
                        n: s.n,
                        hi: s.n as f64 - 1.,
                        ..BOOL
                    },
                );
                (Single(p), "원핫 -> 번호")
            }
            Single(x) if t.kind == "onehot" && s.grid >= 1. && s.lo >= 0. && s.hi < t.n as f64 => {
                let mut lanes = vec![];
                for j in 0..t.n {
                    let n = self.add(json!({"op":"constant","value":j}));
                    lanes.push(self.add(json!({"op":"compare","relation":"==","a":x,"b":n})));
                }
                (Bundle(lanes, true), "번호 -> 원핫")
            }
            Single(x) if t.kind == "bool" && s.grid >= 1. => {
                let n = self.add(json!({"op":"constant","value":threshold.unwrap_or(1.)}));
                (
                    Single(self.add(json!({"op":"compare","relation":">=","a":x,"b":n}))),
                    "정수 -> 참거짓",
                )
            }
            Single(x) if map && s.lo.is_finite() && s.hi.is_finite() && s.lo < s.hi => {
                let scale = (t.hi - t.lo) / (s.hi - s.lo);
                let shift = t.lo - s.lo * scale;
                let grid = (s.grid * scale.abs()).min(low_power(shift));
                let max = (s.lo * scale)
                    .abs()
                    .max((s.hi * scale).abs())
                    .max(t.lo.abs())
                    .max(t.hi.abs());
                if !(scale > 0.
                    && log2_is_integer(scale)
                    && f(scale) == scale
                    && f(shift) == shift
                    && grid >= pow2(-149)
                    && max <= pow2(24) * grid)
                {
                    return Err(at.compile("범위 배율을 정확히 증명할 수 없습니다"));
                }
                (
                    Single(self.add(json!({"op":"affine","terms":[[x,scale]],"bias":shift}))),
                    "범위 배율과 옮기기",
                )
            }
            Single(x) if t.kind != "onehot" && (t.kind == "real" || s.grid >= 1.) => (
                Single(self.add(json!({"op":"clamp","value":x,"low":t.lo,"high":t.hi}))),
                "범위 자르기",
            ),
            _ => return Err(at.compile("이 포트 규격으로 정확히 바꿀 수 없습니다")),
        };
        if !manual {
            self.adapters
                .push(json!({"kind":kind,"blockId":block_id(i),"from":s.value(),"to":target}));
        }
        Ok(result)
    }
    fn direction(&mut self, i: Id) -> Result<()> {
        let b = &self.nodes[i];
        let name = b.name().trim();
        let n = integer(b.num("N"), b.at)?;
        let index = integer(b.num("INDEX"), b.at)?;
        if name.is_empty() || n > 100000 || index < 0 || index >= n {
            return Err(b.at.compile("방향 이름과 칸 번호를 확인하세요"));
        }
        let n = n as usize;
        let id = if let Some(g) = self.onehot.iter().find(|g| g["name"] == name) {
            if g["members"].as_array().map(Vec::len) != Some(n) {
                return Err(b.at.compile("같은 방향 이름의 칸 개수가 다릅니다"));
            }
            js_str(g["members"].get(index as usize))
        } else {
            let mut members = vec![];
            for j in 0..n {
                let id = self.add(json!({"op":"source"}));
                let cell_name = format!("{name}[{j}]");
                self.sources.insert(cell_name.clone(), self.cells.len());
                self.cells.push(
                    json!({"id":id,"name":cell_name,"policy":1,"min":0,"max":1,"grid":1,"initial":usize::from(j==0)}),
                );
                self.known.insert(id.clone(), BOOL);
                members.push(id);
            }
            self.onehot.push(json!({"name":name,"members":members}));
            members[index as usize].clone()
        };
        self.cache[i] = Some(Single(id));
        Ok(())
    }

    fn cell(&mut self, i: Id) -> Result<()> {
        let b = &self.nodes[i];
        let name = b.name().trim();
        if name.is_empty() {
            return Err(b.at.compile("칸 이름을 넣어 주세요"));
        }
        let policy = if b.kind == "input" { 1 } else { 3 };
        let (lo, hi, init) = (b.num("MIN"), b.num("MAX"), b.num("INITIAL"));
        let grid = if !b.fields["GRID"].is_null() && b.fields["GRID"] != "" {
            Some(b.num("GRID"))
        } else if b.flag("INTEGER") {
            Some(1.)
        } else {
            None
        };
        if lo > init || init > hi || grid == Some(1.) && init.fract() != 0. {
            return Err(b.at.compile("칸 처음값이 범위 또는 정수 선언과 맞지 않습니다"));
        }
        if [lo, hi, init].iter().any(|&x| !f(x).is_finite()) {
            return Err(b.at.compile("유한한 f32 숫자가 필요합니다"));
        }
        if let Some(g) = grid {
            if !(pow2(-149)..=pow2(127)).contains(&g) || !log2_is_integer(g) || f(init) % g != 0. {
                return Err(b.at.compile("칸 격자와 처음값을 확인하세요"));
            }
        }
        let id = if let Some(&j) = self.sources.get(name) {
            let c = &self.cells[j];
            if c["policy"] != policy
                || c["initial"].as_f64() != Some(init)
                || c["min"].as_f64() != Some(lo)
                || c["max"].as_f64() != Some(hi)
                || c["grid"].as_f64() != grid
            {
                return Err(b.at.compile(format!("같은 이름의 칸 선언이 다릅니다 ({name})")));
            }
            js_str(c.get("id"))
        } else {
            let id = self.add(json!({"op":"source","blockId":block_id(i)}));
            let mut cell = json!({"id":id,"name":name,"policy":policy,"initial":init,"min":lo,"max":hi});
            if let Some(g) = grid {
                cell["grid"] = json!(g);
            }
            self.sources.insert(name.to_string(), self.cells.len());
            self.cells.push(cell);
            self.known.insert(id.clone(), Spec::range(lo, hi, grid.unwrap_or(0.)));
            id
        };
        self.cache[i] = Some(Single(id));
        Ok(())
    }

    // 긴 정하기 사슬도 호출 스택을 쓰지 않도록 부품을 만드는 일을 따로 쌓는다.
    fn read(&mut self, root: Id) -> Result<Wire> {
        enum Task {
            Read(Id),
            Adapt(Id, bool),
            Build(Id, usize),
        }
        use Task::*;
        let mut stack = vec![Read(root)];
        let mut values = vec![];
        while let Some(task) = stack.pop() {
            match task {
                Read(i) => {
                    if let Some(w) = &self.cache[i] {
                        values.push(w.clone());
                        continue;
                    }
                    let b = &self.nodes[i];
                    let mut inputs: Vec<_> = b.inputs.iter().collect();
                    // 부품을 만드는 순서는 앞 단계의 입력 키 순서와 별개다.
                    inputs.sort_by_key(|(key, _)| {
                        let n = key.get(1..).and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
                        let rank = match key.as_str() {
                            "INDEX" => 0,
                            "C" if b.mode() == "select" => 0,
                            "B" if matches!(b.mode(), "<" | "<=") => 0,
                            "A" => 1,
                            "B" => 2,
                            "C" => 3,
                            _ if key.starts_with('G') => 2,
                            _ => 1,
                        };
                        (rank, n)
                    });
                    stack.push(Build(i, inputs.len()));
                    for (key, x) in inputs.into_iter().rev() {
                        if b.kind == "decision" {
                            if matches!(b.mode(), "and" | "or" | "not") {
                                stack.push(Adapt(i, false));
                            } else if b.mode() == "select" && key == "C" {
                                stack.push(Adapt(i, true));
                            }
                        }
                        stack.push(Read(*x));
                    }
                }
                Adapt(i, condition) => {
                    let at = self.nodes[i].at;
                    let w = values.pop().ok_or_else(|| at.compile("조건 입력이 비었습니다"))?;
                    let v = if !condition || self.spec(&w, at)?.grid >= 1. {
                        self.adapt(w, &json!({"kind":"bool"}), i, false, false)?
                    } else {
                        w
                    };
                    values.push(v);
                }
                Build(i, n) => {
                    let start = values
                        .len()
                        .checked_sub(n)
                        .ok_or_else(|| self.nodes[i].at.compile("입력이 비었습니다"))?;
                    let w = self.make(i, &values[start..])?;
                    values.truncate(start);
                    self.cache[i] = Some(w.clone());
                    values.push(w);
                }
            }
        }
        values
            .pop()
            .ok_or_else(|| self.nodes[root].at.compile("값이 비었습니다"))
    }

    fn vector(&mut self, v: Vec<String>, at: Pos) -> Result<Wire> {
        let mut hot = self.onehot.iter().any(|g| g["members"] == json!(v));
        if !hot && !v.is_empty() {
            let part = |id: &str| part_number(id).and_then(|i| self.parts.get(i));
            let base = part(&v[0]).and_then(|p| p["a"].as_str()).map(str::to_owned);
            if let Some(x) = base {
                let encoded = v.iter().enumerate().all(|(j, id)| {
                    part(id).is_some_and(|p| {
                        p["op"] == "compare"
                            && p["relation"] == "=="
                            && p["a"] == x
                            && p["b"].as_str().and_then(part).and_then(|q| q["value"].as_f64()) == Some(j as f64)
                    })
                });
                if encoded {
                    let s = self.spec(&Single(x), at)?;
                    hot = s.grid >= 1. && s.lo >= 0. && s.hi < v.len() as f64;
                }
            }
        }
        Ok(Bundle(v, hot))
    }
    fn make(&mut self, i: Id, args: &[Wire]) -> Result<Wire> {
        let b = &self.nodes[i];
        let at = b.at;
        let mode = b.mode();
        let arg = |i: usize| args.get(i).ok_or_else(|| at.compile("값 연결이 비었습니다"));
        if b.kind == "port" {
            return self.adapt(
                arg(0)?.clone(),
                &b.fields["SPEC"],
                i,
                b.flag("ASSERT"),
                b.flag("MANUAL"),
            );
        }
        if b.kind == "lane" {
            let index = integer(b.num("INDEX"), at)?;
            if let Bundle(v, _) = arg(0)? {
                if let Some(s) = v.get(index as usize).filter(|_| index >= 0) {
                    return Ok(Single(s.clone()));
                }
            }
            return Err(at.compile("묶음 칸 번호를 확인하세요"));
        }
        if b.kind == "vector" {
            return self.vector(
                args.iter()
                    .map(|w| w.scalar(at).map(str::to_owned))
                    .collect::<Result<_>>()?,
                at,
            );
        }
        let x = |i| arg(i)?.scalar(at);
        let mut p = match b.kind.as_str() {
            "number" => json!({"op":"constant","value":b.num("VALUE")}),
            "arithmetic" => match mode {
                "abs" => json!({"op":"abs","value":x(0)?}),
                "clamp" => json!({"op":"clamp","value":x(0)?,"low":b.num("LOW"),"high":b.num("HIGH")}),
                "divide" => json!({"op":"divide","value":x(0)?,"divisor":b.num("DIVISOR")}),
                "min" | "max" | "multiply" => json!({"op":mode,"a":x(0)?,"b":x(1)?}),
                "affine" | "reglu" => {
                    let count = b.inputs.iter().filter(|(k, _)| k.starts_with('A')).count();
                    let terms = |start, end, key| -> Result<Value> {
                        let mut v = vec![];
                        for j in start..end {
                            v.push(json!([x(j)?, b.num(&format!("{key}{}", j - start))]));
                        }
                        Ok(Value::Array(v))
                    };
                    let mut p = json!({"op":mode,"terms":terms(0,count,"W")?,"bias":b.num("BIAS")});
                    if mode == "reglu" {
                        p["gate"] = terms(count, args.len(), "GW")?;
                        p["gateBias"] = json!(b.num("GATE_BIAS"));
                    }
                    p
                }
                "scale" => json!({"op":"affine","terms":[[x(0)?,b.num("SCALE")]],"bias":0}),
                "subtract" | "add" => {
                    json!({"op":"affine","terms":[[x(0)?,1],[x(1)?,if mode=="subtract"{-1}else{1}]],"bias":0})
                }
                _ => return Err(at.compile(format!("알 수 없는 산술 연산입니다 ({mode})"))),
            },
            "decision" => match mode {
                "and" | "or" => json!({"op":mode,"a":x(0)?,"b":x(1)?}),
                "not" => json!({"op":"not","a":x(0)?}),
                "select" => json!({"op":"select","condition":x(0)?,"yes":x(1)?,"no":x(2)?}),
                "boolean" => json!({"op":"boolean","value":x(0)?}),
                _ => {
                    let rel = match mode {
                        "<" => ">",
                        "<=" => ">=",
                        "!=" => "==",
                        other => other,
                    };
                    let mut p = json!({"op":"compare","relation":rel,"a":x(0)?,"b":x(1)?});
                    if !b.fields["EPSILON"].is_null() && b.fields["EPSILON"] != "" {
                        p["epsilon"] = json!(b.num("EPSILON"));
                    }
                    if mode == "!=" {
                        p["blockId"] = json!(block_id(i));
                        json!({"op":"not","a":self.add(p)})
                    } else {
                        p
                    }
                }
            },
            "table" => {
                let candidates = (1..args.len()).map(x).collect::<Result<Vec<_>>>()?;
                json!({"op":"index","index":x(0)?,"candidates":candidates})
            }
            _ => return Err(at.compile("값으로 쓸 수 없는 블록입니다")),
        };
        p["blockId"] = json!(block_id(i));
        Ok(Single(self.add(p)))
    }
}

pub(super) fn build(nodes: &[Block], ticks: Vec<Value>, learned: Value) -> Result<(Value, Program)> {
    let mut c = Builder {
        nodes,
        cache: vec![None; nodes.len()],
        parts: vec![],
        cells: vec![],
        sources: HashMap::new(),
        onehot: vec![],
        adapters: vec![],
        known: HashMap::new(),
    };
    for (i, b) in nodes.iter().enumerate() {
        if b.kind == "direction" {
            c.direction(i)?;
        }
    }
    for (i, b) in nodes.iter().enumerate() {
        if matches!(b.kind.as_str(), "input" | "memory") {
            c.cell(i)?;
        }
    }
    let mut outputs = vec![];
    let mut names = HashSet::new();
    let mut lanes = HashSet::new();
    for (i, b) in nodes.iter().enumerate() {
        let name = b.name().trim();
        if b.kind == "memory" {
            if b.find("WHEN").is_some() {
                return Err(b.at.compile("기억의 조건은 맨 바깥 문장에만 쓸 수 있습니다"));
            }
            if let Some(next) = b.find("NEXT") {
                let cell = c.sources[name];
                let row = &c.cells[cell];
                if !row["next"].is_null() {
                    return Err(b.at.compile(format!("다음값은 이름마다 한 곳에 연결하세요 ({name})")));
                }
                let kind = if row["grid"].as_f64().unwrap_or_default() >= 1. {
                    "int"
                } else {
                    "real"
                };
                let target = json!({"kind":kind,"min":row["min"],"max":row["max"],"grid":row["grid"]});
                let v = c.read(next)?;
                let w = c.adapt(v, &target, i, false, false)?;
                c.cells[cell]["next"] = json!(w.scalar(b.at)?);
            }
        }
        if b.kind == "output" {
            let v = c.read(b.child("VALUE")?)?;
            if name.is_empty() || !names.insert(name) {
                return Err(b.at.compile("출력 이름을 채우고 서로 다른 이름을 쓰세요"));
            }
            let mut put = |key: String, id: String| -> Result<()> {
                if !lanes.insert(key.clone()) {
                    return Err(b.at.compile("출력 이름이 겹칩니다"));
                }
                outputs.push(json!({"name":key,"value":id}));
                Ok(())
            };
            match v {
                Single(id) => put(name.to_owned(), id)?,
                Bundle(v, _) => {
                    for (j, id) in v.into_iter().enumerate() {
                        put(format!("{name}[{j}]"), id)?;
                    }
                }
            }
        }
    }
    for (i, b) in nodes.iter().enumerate() {
        if b.kind == "memory" && c.cells[c.sources[b.name().trim()]]["next"].is_null() {
            return Err(b.at.compile(format!("기억 칸 다음값을 연결하세요 ({})", b.name())));
        }
        if !b.kind.is_empty() && b.kind != "output" && c.cache[i].is_none() {
            c.read(i)?;
        }
    }
    let mut doc = json!({"version":1});
    doc["parts"] = Value::Array(c.parts);
    doc["cells"] = Value::Array(c.cells);
    doc["outputs"] = Value::Array(outputs);
    doc["inputs"] = Value::Array(ticks);
    doc["adapters"] = Value::Array(c.adapters);
    if !c.onehot.is_empty() {
        doc["onehot"] = Value::Array(c.onehot);
    }
    if learned.as_array().is_some_and(|a| !a.is_empty()) {
        doc["learnedConnections"] = learned;
    }
    let program = crate::compile(&doc, &[]).map_err(|e| at_error(nodes, Pos(1, 1), e))?;
    Ok((doc, program))
}
