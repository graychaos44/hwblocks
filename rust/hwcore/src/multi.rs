//! 같은 틱의 입력을 독립 회로에 나눠 주고, 이름이 겹치는 출력마다 한 회로를 고른다.
use crate::{Circuit, HwError, Policy, Runner};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Arbiter {
    Order,
    Priority,
    Score,
}

/// 점수 방식에서 겹치는 칸을 쓰는 회로는 점수를 내는 출력 이름을 지정한다.
pub struct Member<'a> {
    pub name: &'a str,
    pub circuit: &'a Circuit,
    pub priority: i32,
    pub score: Option<&'a str>,
}

#[derive(Debug, PartialEq)]
pub struct Selection<'a> {
    pub name: &'a str,
    pub value: f32,
    pub source: &'a str,
}

struct Unit<'a> {
    name: &'a str,
    runner: Runner<&'a Circuit>,
    input_indices: Vec<usize>,
    row: Vec<Option<f32>>,
    score_index: Option<usize>,
    rank: f64,
}

struct Slot<'a> {
    name: &'a str,
    // 목록 순서대로 (회로 번호, 그 회로의 출력 번호)를 보관한다.
    writers: Vec<(usize, usize)>,
}

pub struct MultiRunner<'a> {
    units: Vec<Unit<'a>>,
    inputs: Vec<&'a str>,
    slots: Vec<Slot<'a>>,
    outputs: Vec<Selection<'a>>,
}

impl<'a> MultiRunner<'a> {
    pub fn new(members: &[Member<'a>], arbiter: Arbiter) -> Result<Self, HwError> {
        if members.is_empty() {
            return Err(HwError::Format("회로 목록이 비었습니다".into()));
        }
        let mut units = Vec::new();
        let mut inputs = Vec::new();
        let mut slots = Vec::new();
        let mut names = HashSet::new();
        let mut input_map = HashMap::new();
        let mut output_map = HashMap::new();
        for (i, m) in members.iter().enumerate() {
            if m.name.trim().is_empty() || !names.insert(m.name) {
                return Err(HwError::Format(format!("비었거나 중복된 회로 이름 ({})", m.name)));
            }
            let mut input_indices = Vec::new();
            for cell in m.circuit.cells.iter().filter(|c| c.policy == Policy::Input) {
                let index = input_map.entry(cell.name.as_str()).or_insert_with(|| {
                    inputs.push(cell.name.as_str());
                    inputs.len() - 1
                });
                input_indices.push(*index);
            }
            let mut score_index = None;
            for (j, out) in m.circuit.outputs.iter().enumerate() {
                let index = output_map.entry(out.name.as_str()).or_insert_with(|| {
                    slots.push(Slot { name: &out.name, writers: Vec::new() });
                    slots.len() - 1
                });
                let writers = &mut slots[*index].writers;
                if writers.last().is_some_and(|&(k, _)| k == i) {
                    return Err(HwError::Format(format!("{} 회로의 중복 출력 ({})", m.name, out.name)));
                }
                writers.push((i, j));
                if m.score == Some(out.name.as_str()) {
                    score_index = Some(j);
                }
            }
            if let Some(name) = m.score {
                if score_index.is_none() {
                    return Err(HwError::Format(format!("{} 회로에 점수 출력이 없습니다 ({name})", m.name)));
                }
            }
            // i32 우선순위와 f32 점수를 모두 반올림 없이 비교한다. 목록 순서는 전부 동점이다.
            units.push(Unit {
                name: m.name,
                runner: Runner::new(m.circuit),
                row: vec![None; input_indices.len()],
                input_indices,
                score_index: if arbiter == Arbiter::Score { score_index } else { None },
                rank: if arbiter == Arbiter::Priority { f64::from(m.priority) } else { 0.0 },
            });
        }
        if arbiter == Arbiter::Score {
            for slot in slots.iter().filter(|s| s.writers.len() > 1) {
                for &(i, _) in &slot.writers {
                    if units[i].score_index.is_none() {
                        return Err(HwError::Format(format!(
                            "{} 회로에 {} 중재용 score가 필요합니다",
                            units[i].name, slot.name
                        )));
                    }
                }
            }
        }
        Ok(Self { units, inputs, outputs: Vec::with_capacity(slots.len()), slots })
    }

    /// 회로 목록과 각 회로의 입력 순서대로 처음 나타난 이름만 모은다.
    pub fn input_names(&self) -> &[&'a str] {
        &self.inputs
    }

    /// 마지막으로 성공한 틱의 결과다. 시작 직후와 초기화 직후에는 비어 있다.
    pub fn outputs(&self) -> &[Selection<'a>] {
        &self.outputs
    }

    pub fn reset(&mut self) {
        for unit in &mut self.units {
            unit.runner.reset();
        }
        self.outputs.clear();
    }

    /// 생략한 입력은 회로마다 직전 값을 쓴다. 실패하면 모든 회로의 기억과 틱을 유지한다.
    pub fn advance(&mut self, input: &[Option<f32>]) -> Result<u64, HwError> {
        if input.len() != self.inputs.len() {
            return Err(HwError::Run("입력 목록 길이가 다릅니다".into()));
        }
        for u in &mut self.units {
            for (dst, &src) in u.row.iter_mut().zip(&u.input_indices) {
                *dst = input[src];
            }
            u.runner.prepare(&u.row).map_err(|e| match e {
                HwError::Run(msg) => HwError::Run(format!("{} 회로 ({msg})", u.name)),
                other => other,
            })?;
            if let Some(j) = u.score_index {
                let score = u.runner.output(j);
                if !score.is_finite() {
                    return Err(HwError::Run(format!("{} 회로의 점수가 유한하지 않습니다", u.name)));
                }
                u.rank = f64::from(score);
            }
        }

        for u in &mut self.units {
            u.runner.commit();
        }
        self.outputs.clear();
        for slot in &self.slots {
            let mut best = slot.writers[0];
            for &(i, j) in &slot.writers[1..] {
                if self.units[i].rank > self.units[best.0].rank {
                    best = (i, j);
                }
            }
            let u = &self.units[best.0];
            self.outputs.push(Selection { name: slot.name, value: u.runner.output(best.1), source: u.name });
        }
        Ok(self.units[0].runner.tick())
    }
}
