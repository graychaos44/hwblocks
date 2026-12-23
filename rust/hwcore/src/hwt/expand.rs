//! 반복과 함수 호출을 펼친다. 정한 이름과 매개는 같은 블록 번호를 다시 쓴다.
use super::*;

type Key = (String, Vec<i64>);
#[derive(Clone, Default)]
struct Env {
    vars: HashMap<String, i64>,
    args: HashMap<String, Id>,
    stack: Vec<String>,
    instance: usize,
}

#[derive(Default)]
struct Flat {
    nodes: Vec<Block>,
    roots: Vec<Id>,
    names: HashMap<Key, Id>,
    bound: Vec<Key>,
    groups: HashMap<String, (usize, usize, Id)>,
    steps: usize,
    instance: usize,
}

pub(super) fn expand(src: &Source) -> Result<Vec<Block>> {
    let mut flat = Flat::default();
    flat.statements(src, &src.top, &Env::default(), 0)?;
    flat.merge()?;
    check_functions(src)?;
    // 쓰지 않은 매개 식은 버린다. 입력묶음과 이름 붙인 식은 연결되지 않아도 남긴다.
    let mut keep = vec![false; flat.nodes.len()];
    let mut todo = flat.roots;
    todo.extend(flat.names.values().copied());
    for &(rows, cols, base) in flat.groups.values() {
        todo.extend(base..base + rows * cols);
    }
    while let Some(i) = todo.pop() {
        if keep[i] {
            continue;
        }
        keep[i] = true;
        todo.extend(flat.nodes[i].inputs.iter().map(|x| x.1));
    }
    for (i, b) in flat.nodes.iter_mut().enumerate() {
        if !keep[i] {
            b.kind.clear();
        }
    }
    Ok(flat.nodes)
}

fn check_functions(src: &Source) -> Result<()> {
    let mut done = HashSet::new();
    let mut visiting = HashSet::new();
    for &id in src.funcs.values() {
        let mut todo = vec![(id, false)];
        while let Some((i, end)) = todo.pop() {
            let b = &src.blocks[i];
            if done.contains(&i) {
                continue;
            }
            if end {
                visiting.remove(&i);
                done.insert(i);
                continue;
            }
            if !visiting.insert(i) {
                return Err(b
                    .at
                    .compile(format!("함수는 자기 자신을 다시 부를 수 없습니다 ({})", b.name())));
            }
            todo.push((i, true));
            if b.kind == "call" {
                if let Some(&def) = src.funcs.get(b.name()) {
                    todo.push((def, false));
                }
            }
            for &(_, x) in &b.inputs {
                todo.push((x, false));
            }
        }
    }
    Ok(())
}

fn key(b: &Block, env: &Env) -> Result<Key> {
    let mut indices = vec![];
    if let Some(list) = b.fields["indices"].as_array() {
        for v in list {
            indices.push(calc::index(v.as_str().unwrap_or(""), &env.vars, b.at)?);
        }
    }
    Ok((b.name().trim().to_owned(), indices))
}

impl Flat {
    fn step(&mut self, at: Pos) -> Result<()> {
        self.steps += 1;
        if self.steps > 100000 {
            return Err(at.compile("펼친 블록이 너무 많습니다. 반복 범위를 줄여 주세요"));
        }
        Ok(())
    }
    fn push(&mut self, b: Block) -> Result<Id> {
        self.step(b.at)?;
        let id = self.nodes.len();
        self.nodes.push(b);
        Ok(id)
    }
    fn statements(&mut self, src: &Source, body: &[Id], env: &Env, depth: usize) -> Result<()> {
        for &i in body {
            let b = &src.blocks[i];
            let at = b.at;
            if depth > 120 {
                return Err(at.compile("반복이나 함수가 너무 깊습니다"));
            }
            match b.kind.as_str() {
                "let" => {
                    let k = key(b, env)?;
                    if k.0.is_empty() {
                        return Err(at.compile("이름을 넣어 주세요"));
                    }
                    if self.names.contains_key(&k) {
                        return Err(at.compile(format!("같은 이름을 두 번 정했습니다 ({})", b.name())));
                    }
                    let id = self.expr(src, b.child("VALUE")?, env, depth + 1)?;
                    self.bound.push(k.clone());
                    self.names.insert(k, id);
                    self.roots.push(id);
                }
                "loop" => {
                    let a = integer(b.num("A"), at)?;
                    let z = integer(b.num("B"), at)?;
                    if (z - a).abs() > 10000 {
                        return Err(at.compile("반복 범위는 10000 이하로 줄여 주세요"));
                    }
                    let mut inner = env.clone();
                    for j in 0..=(z - a).abs() {
                        self.step(at)?;
                        inner.vars.insert(b.text("VAR").into(), a + j * (z - a).signum());
                        let mark = self.bound.len();
                        self.statements(src, &b.body, &inner, depth + 1)?;
                        // 번호가 없는 이름은 한 번 반복하는 동안만 보인다.
                        self.bound[mark..].sort_by_key(|k| k.1.is_empty());
                        while self.bound.len() > mark && self.bound.last().is_some_and(|k| k.1.is_empty()) {
                            if let Some(k) = self.bound.pop() {
                                self.names.remove(&k);
                            }
                        }
                    }
                }
                "group" => {
                    let r = integer(b.num("ROWS"), at)?;
                    let c = integer(b.num("COLS"), at)?;
                    if r <= 0 || c <= 0 || r > 10000 || c > 10000 || r * c > 10000 || self.groups.contains_key(b.name())
                    {
                        return Err(at.compile("입력 묶음 이름과 크기를 확인하세요"));
                    }
                    self.groups
                        .insert(b.name().into(), (r as usize, c as usize, self.nodes.len()));
                    for row in 0..r {
                        for col in 0..c {
                            let mut fields = b.fields.clone();
                            fields["NAME"] = json!(format!("{}[{row},{col}]", b.name()));
                            self.push(Block::new(at, "input", fields))?;
                        }
                    }
                }
                _ => {
                    let id = self.expr(src, i, env, depth + 1)?;
                    self.roots.push(id);
                }
            }
        }
        Ok(())
    }
    fn expr(&mut self, src: &Source, i: Id, env: &Env, depth: usize) -> Result<Id> {
        let b = &src.blocks[i];
        let at = b.at;
        if depth > 120 {
            return Err(at.compile("식이나 함수 호출이 너무 깊습니다"));
        }
        let ix = |k| calc::index(b.text(k), &env.vars, at);
        let child = |flat: &mut Self, k: &str| flat.expr(src, b.child(k)?, env, depth + 1);
        match b.kind.as_str() {
            "get" => self
                .names
                .get(&key(b, env)?)
                .copied()
                .ok_or_else(|| at.compile(format!("먼저 이름을 정해 주세요 ({})", b.name()))),
            "arg" => env
                .args
                .get(b.name())
                .copied()
                .ok_or_else(|| at.compile(format!("없는 매개 이름입니다 ({})", b.name()))),
            "cell" => {
                let (r, c) = (ix("I")?, ix("J")?);
                if let Some(&(rows, cols, base)) = self.groups.get(b.name()) {
                    if r >= 0 && c >= 0 && (r as usize) < rows && (c as usize) < cols {
                        let offset = r as usize * cols + c as usize;
                        let cell = base + offset;
                        if let Some(rules) = src.cell_sentinels.get(&self.nodes[cell].at) {
                            let rule = rules
                                .get(offset)
                                .ok_or_else(|| at.compile("입력묶음 대신 값이 부족합니다"))?;
                            let wrapped = rule.wrap(at, cell, |node| self.push(node))?;
                            return self.push(wrapped);
                        }
                        return Ok(cell);
                    }
                }
                Err(at.compile("입력 묶음 이름과 행, 열 범위를 확인하세요"))
            }
            "integer" => self.push(Block::number(at, ix("EXPR")? as f64)),
            "call" => self.call(src, b, env, depth),
            "many" | "fold" => {
                let mut values = vec![];
                let (mut offset, mut step) = (0, 1);
                if b.kind == "fold" {
                    let (a, z) = (ix("A")?, ix("B")?);
                    if (z - a).abs() > 10000 {
                        return Err(at.compile("번호 목록 범위는 10000 이하로 줄여 주세요"));
                    }
                    offset = a;
                    step = (z - a).signum();
                    let mut inner = env.clone();
                    let value = b.child("VALUE")?;
                    for j in 0..=(z - a).abs() {
                        inner.vars.insert(b.text("VAR").into(), a + j * step);
                        values.push(self.expr(src, value, &inner, depth + 1)?);
                    }
                } else {
                    for j in 0..b.inputs.len() {
                        values.push(child(self, &format!("V{j}"))?);
                    }
                }
                self.reduce(at, b.mode(), values, offset, step)
            }
            "decision" if matches!(b.mode(), "between" | "between_lt") => {
                let (x, lo, hi) = (child(self, "A")?, child(self, "B")?, child(self, "C")?);
                let low = self.push(binary(at, "decision", ">=", x, lo))?;
                let high = self.push(binary(
                    at,
                    "decision",
                    if b.mode() == "between" { ">=" } else { ">" },
                    hi,
                    x,
                ))?;
                self.push(binary(at, "decision", "and", low, high))
            }
            _ => {
                let mut node = Block::new(at, &b.kind, b.fields.clone());
                if b.kind == "memory" && !env.stack.is_empty() {
                    node.fields["NAME"] = json!(format!("호출{}/{}", env.instance, b.name()));
                }
                for (k, id) in &b.inputs {
                    node.inputs.push((k.clone(), self.expr(src, *id, env, depth + 1)?));
                }
                self.push(node)
            }
        }
    }
    fn call(&mut self, src: &Source, b: &Block, env: &Env, depth: usize) -> Result<Id> {
        let name = b.name();
        let at = b.at;
        let &id = src
            .funcs
            .get(name)
            .ok_or_else(|| at.compile(format!("함수를 먼저 정의해 주세요 ({name})")))?;
        if env.stack.iter().any(|s| s == name) {
            return Err(at.compile(format!("함수는 자기 자신을 다시 부를 수 없습니다 ({name})")));
        }
        let def = &src.blocks[id];
        let params: Vec<_> = def
            .text("PARAMS")
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if params.len() != b.inputs.len() || params.iter().collect::<HashSet<_>>().len() != params.len() {
            return Err(at.compile(format!("매개 이름과 입력 개수를 확인하세요 ({name})")));
        }
        let ports = &def.fields["ports"];
        let mut inner = env.clone();
        inner.stack.push(name.into());
        inner.args.clear();
        for (j, p) in params.iter().enumerate() {
            let mut v = self.expr(src, b.child(&format!("V{j}"))?, env, depth + 1)?;
            if let Some(spec) = ports["inputs"].get(j).filter(|s| !s.is_null()) {
                v = self.push(Block::new(at, "port", json!({"SPEC":spec})).input("VALUE", v))?;
            }
            inner.args.insert(p.to_string(), v);
            inner.vars.remove(*p);
            if self.nodes[v].kind == "number" {
                if let Ok(n) = integer(self.nodes[v].num("VALUE"), at) {
                    inner.vars.insert(p.to_string(), n);
                }
            }
        }
        inner.instance = self.instance;
        self.instance += 1;
        let mark = self.bound.len();
        self.statements(src, &def.body, &inner, depth + 1)?;
        let mut v = self.expr(src, def.child("VALUE")?, &inner, depth + 1)?;
        if !ports["output"].is_null() {
            v = self.push(Block::new(at, "port", json!({"SPEC":ports["output"],"ASSERT":true})).input("VALUE", v))?;
        }
        for k in self.bound.drain(mark..) {
            self.names.remove(&k);
        }
        Ok(v)
    }
    fn reduce(&mut self, at: Pos, mode: &str, mut v: Vec<Id>, offset: i64, step: i64) -> Result<Id> {
        if mode == "priority" {
            if v.len().is_multiple_of(2) {
                return Err(at.compile("첫번째참의 조건과 기본값을 확인하세요"));
            }
            let mut out = v.pop().ok_or_else(|| at.compile("기본값이 필요합니다"))?;
            for pair in v.as_chunks::<2>().0.iter().rev() {
                out = self.push(select(at, pair[0], pair[1], out))?;
            }
            return Ok(out);
        }
        if mode == "first" {
            let mut out = self.push(Block::number(at, -1.))?;
            for (i, &cond) in v.iter().enumerate().rev() {
                let n = self.push(Block::number(at, (offset + i as i64 * step) as f64))?;
                out = self.push(select(at, cond, n, out))?;
            }
            return Ok(out);
        }
        if v.is_empty() {
            return self.push(Block::number(at, if mode == "and" { 1. } else { 0. }));
        }
        while v.len() > 1 {
            let mut next = vec![];
            for pair in v.chunks(2) {
                next.push(if pair.len() == 1 {
                    pair[0]
                } else {
                    self.push(binary(at, "decision", mode, pair[0], pair[1]))?
                });
            }
            v = next;
        }
        Ok(v[0])
    }
    fn merge(&mut self) -> Result<()> {
        let mut by_name = HashMap::new();
        let mut groups: Vec<Vec<Id>> = vec![];
        for &id in &self.roots {
            let b = &self.nodes[id];
            if b.kind != "memory" || b.find("NEXT").is_none() {
                continue;
            }
            let j = *by_name.entry(b.name().trim().to_owned()).or_insert_with(|| {
                groups.push(vec![]);
                groups.len() - 1
            });
            groups[j].push(id);
        }
        let mut removed = HashSet::new();
        for ids in groups {
            if !ids.iter().any(|&id| self.nodes[id].find("WHEN").is_some()) {
                continue;
            }
            let first = ids[0];
            let mut out = None;
            for (j, &id) in ids.iter().enumerate() {
                let b = &self.nodes[id];
                if b.find("WHEN").is_none() {
                    if j + 1 != ids.len() {
                        return Err(b.at.compile("조건 없는 다음값은 맨 끝에 한 번만 씁니다"));
                    }
                    out = Some(b.child("NEXT")?);
                }
                for k in ["MIN", "MAX", "INITIAL", "INTEGER", "GRID"] {
                    if js_str(b.fields.get(k)) != js_str(self.nodes[first].fields.get(k)) {
                        return Err(b.at.compile("같은 이름의 기억 선언이 다릅니다"));
                    }
                }
            }
            let mut value = if let Some(id) = out {
                id
            } else {
                self.push(Block::new(
                    self.nodes[first].at,
                    "memory",
                    self.nodes[first].fields.clone(),
                ))?
            };
            for &id in ids.iter().rev() {
                let b = &self.nodes[id];
                if let Some(c) = b.find("WHEN") {
                    value = self.push(select(b.at, c, b.child("NEXT")?, value))?;
                }
            }
            self.nodes[first].inputs = vec![("NEXT".into(), value)];
            removed.extend(ids.into_iter().skip(1));
        }
        self.roots.retain(|i| !removed.contains(i));
        Ok(())
    }
}
