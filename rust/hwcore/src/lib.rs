//! hwblocks circuit core. Stage 1: `.hwc` reader and tick runner. Stage 2: compiler (lower + compile) from circuit JSON.
//! No unsafe code. Malformed files return `HwError`, never panic.
#![forbid(unsafe_code)]

mod compile;
mod export;
mod format;
mod hwt;
pub use hwt::{parse_hwt, parse_hwt_with_knobs, Hwt};
mod json;
mod incr;
mod jsnum;
mod lower;
mod opt;
mod prun;
pub use json::{forget as forget_json, parse as parse_json};
pub use jsnum::nf64;
mod runner;
pub mod multi;
mod table;

pub use format::{Cell, Circuit, Layer, Output, Policy};
pub use runner::Runner;
pub use compile::{compile, network_json, statistics_json, CellInfo, Kind, Op, Program};
pub use export::export_hwc;
pub use opt::{cse, CseStats};
pub use table::{build as build_tables, counters as table_counters, TableCfg, TableStats};
pub use lower::CompileError;
pub use prun::ProgramRunner;

/// Error type: `Format` = bad file, `Run` = bad input or value out of range while running.
#[derive(Debug, Clone, PartialEq)]
pub enum HwError {
    Format(String),
    Run(String),
}

impl std::fmt::Display for HwError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HwError::Format(m) => write!(f, "format error: {m}"),
            HwError::Run(m) => write!(f, "run error: {m}"),
        }
    }
}

impl std::error::Error for HwError {}

/// Hex of the f32 bit pattern, same as `H.hex` in hwcore.js.
pub fn hex(x: f32) -> String {
    format!("0x{:08x}", x.to_bits())
}
