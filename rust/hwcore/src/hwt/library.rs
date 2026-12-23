//! 부품 목록에 있는 경로만 열고 압축된 공통 부분은 참조할 때 푼다.
use super::*;
use std::path::{Path, PathBuf};

const ORDER: &str = "\0순서";

pub(super) fn load(src: &mut Source, at: Pos, name: &str) -> Result<(String, String)> {
    let dir = if Path::new("library/index.json").is_file() {
        PathBuf::from("library")
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../library")
    };
    let read = |rel: &str| {
        std::fs::read(dir.join(rel)).map_err(|e| at.error("파일", format!("라이브러리 {rel} 읽기 실패 ({e})")))
    };
    let bad = || at.syntax(format!("라이브러리 부품을 읽을 수 없습니다 ({name})"));
    let listing: Value = serde_json::from_slice(&read("index.json")?).map_err(|_| bad())?;
    let items = listing["items"].as_array().ok_or_else(bad)?;
    let it = items
        .iter()
        .find(|v| v["id"] == name)
        .or_else(|| items.iter().find(|v| v["name"] == name))
        .ok_or_else(|| {
            if listing["circuitItems"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v["id"] == name))
            {
                at.syntax(format!("회로 부품은 블록으로 쓸 수 없습니다 ({name})"))
            } else {
                let near = items
                    .iter()
                    .filter_map(|it| it["id"].as_str())
                    .filter(|id| id.contains(name) || name.contains(id))
                    .take(5)
                    .collect::<Vec<_>>();
                if near.is_empty() {
                    at.syntax(format!("없는 라이브러리 부품입니다 ({name})"))
                } else {
                    at.syntax(format!(
                        "없는 라이브러리 부품입니다 ({name}). 비슷한 이름은 {}입니다",
                        near.join(", ")
                    ))
                }
            }
        })?;
    let path = it["path"].as_str().ok_or_else(bad)?;
    if Path::new(path)
        .components()
        .any(|p| !matches!(p, std::path::Component::Normal(_)))
    {
        return Err(bad());
    }
    let doc = crate::json::parse_with(&read(path)?, |obj, k, v| {
        if v.is_object() && k.starts_with(|c: char| c.is_ascii_uppercase()) {
            if let Some(keys) = obj.entry(ORDER).or_insert_with(|| json!([])).as_array_mut() {
                keys.push(json!(k));
            }
        }
    })
    .map_err(|e| at.syntax(format!("부품 JSON 오류 ({e})")))?;
    let result = read_part(src, at, &doc);
    // 긴 준비 문장 사슬은 재귀로 해제하지 않는다.
    let mut todo = vec![doc];
    while let Some(v) = todo.pop() {
        match v {
            Value::Array(a) => todo.extend(a),
            Value::Object(m) => todo.extend(m.into_values()),
            _ => (),
        }
    }
    result
}

fn read_part(src: &mut Source, at: Pos, doc: &Value) -> Result<(String, String)> {
    let packed = doc["hwpack"] == 1;
    let root = if packed { &doc["root"] } else { doc };
    let lib = Library {
        at,
        shared: doc["shared"].as_array().map(Vec::as_slice).unwrap_or(&[]),
    };
    let root = lib.resolve(root)?;
    lib.function(src, &root["definition"], 0)?;
    Ok((js_str(root.get("id")), js_str(root.get("name"))))
}

struct Library<'a> {
    at: Pos,
    shared: &'a [Value],
}

impl<'a> Library<'a> {
    fn resolve(&self, mut v: &'a Value) -> Result<&'a Value> {
        let mut before = self.shared.len();
        while let Some(r) = v.get("$ref") {
            let i = r
                .as_u64()
                .and_then(|x| usize::try_from(x).ok())
                .filter(|&i| i < before)
                .ok_or_else(|| self.at.syntax("잘못된 라이브러리 압축 참조입니다"))?;
            v = &self.shared[i];
            before = i;
        }
        Ok(v)
    }
    fn data(&self, v: &'a Value, depth: usize) -> Result<Value> {
        if depth > 100 {
            return Err(self.at.syntax("부품 필드가 너무 깊습니다"));
        }
        Ok(match self.resolve(v)? {
            Value::Object(obj) => {
                let mut result = json!({});
                for (k, x) in obj {
                    if k != ORDER {
                        result[k] = self.data(x, depth + 1)?;
                    }
                }
                result
            }
            Value::Array(list) => Value::Array(list.iter().map(|x| self.data(x, depth + 1)).collect::<Result<_>>()?),
            x => x.clone(),
        })
    }
    fn function(&self, src: &mut Source, v: &'a Value, depth: usize) -> Result<()> {
        let b = self.block(src, v, depth)?;
        if b.kind != "function" {
            return Err(self.at.syntax("부품 함수 정의가 필요합니다"));
        }
        src.define(b)
    }
    fn chain(&self, src: &mut Source, mut v: &'a Value, depth: usize) -> Result<Vec<Id>> {
        let mut ids = vec![];
        while !v.is_null() {
            v = self.resolve(v)?;
            let b = self.block(src, v, depth)?;
            ids.push(src.push(b));
            v = &self.resolve(&v["next"])?["block"];
        }
        Ok(ids)
    }
    fn block(&self, src: &mut Source, v: &'a Value, depth: usize) -> Result<Block> {
        if depth > 100 || src.blocks.len() >= 500000 {
            return Err(self.at.syntax("라이브러리 블록이 너무 많거나 깊습니다"));
        }
        let v = self.resolve(v)?;
        let kind = v["type"]
            .as_str()
            .and_then(|s| s.strip_prefix("hw_"))
            .ok_or_else(|| self.at.syntax("부품 블록 종류가 없습니다"))?;
        let mut fields = self.data(&v["fields"], 0)?;
        if !fields.is_object() {
            fields = json!({});
        }
        let extra = self.resolve(&v["extraState"])?;
        let mut b = Block::new(self.at, kind, fields);
        if kind == "function" {
            b.fields["ports"] = self.data(&extra["ports"], 0)?;
            b.fields["libraryId"] = extra["libraryId"].clone();
            if let Some(defs) = self.resolve(&extra["definitions"])?.as_array() {
                for def in defs {
                    self.function(src, def, depth + 1)?;
                }
            }
            b.body = self.chain(src, &extra["setup"], depth + 1)?;
        }
        if matches!(kind, "get" | "let") {
            let dim = (b.num("DIM") as usize).min(2);
            b.fields["indices"] = json!(["I", "J"][..dim]
                .iter()
                .map(|k| js_str(b.fields.get(*k)))
                .collect::<Vec<_>>());
        }
        if kind == "port" {
            if let Some(spec) = b.fields["SPEC"].as_str() {
                b.fields["SPEC"] =
                    serde_json::from_str(spec).map_err(|_| self.at.syntax("부품 포트 JSON 오류입니다"))?;
            }
        }
        let inputs = self.resolve(&v["inputs"])?;
        if let Some(order) = inputs[ORDER].as_array() {
            for k in order.iter().filter_map(Value::as_str) {
                let link = self.resolve(&inputs[k])?;
                let child = link
                    .get("block")
                    .or_else(|| link.get("shadow"))
                    .ok_or_else(|| self.at.syntax("부품 입력이 비었습니다"))?;
                if k == "DO" {
                    b.body = self.chain(src, child, depth + 1)?;
                } else {
                    let node = self.block(src, child, depth + 1)?;
                    b = b.input(k, src.push(node));
                }
            }
        }
        Ok(b)
    }
}
