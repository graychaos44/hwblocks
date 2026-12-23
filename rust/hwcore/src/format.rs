//! `.hwc` reader. Layout: scopelib/handwired_core.py section 10.
use crate::HwError;

pub const MAGIC: &[u8; 8] = b"HWCIRC\0\0";
pub const KNOWN_VERSION: u32 = 1;
const MIN_HEADER: usize = 64;

fn bad<T>(m: impl Into<String>) -> Result<T, HwError> {
    Err(HwError::Format(m.into()))
}

/// Bounds-checked little-endian cursor over a byte slice.
struct Cur<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Cur<'a> {
    fn new(b: &'a [u8]) -> Self {
        Cur { b, p: 0 }
    }
    fn left(&self) -> usize {
        self.b.len() - self.p
    }
    fn take(&mut self, n: usize) -> Result<&'a [u8], HwError> {
        if n > self.left() {
            return bad(format!("truncated data (need {n} bytes, {} left)", self.left()));
        }
        let s = &self.b[self.p..self.p + n];
        self.p += n;
        Ok(s)
    }
    fn u32(&mut self) -> Result<u32, HwError> {
        let s = self.take(4)?;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    /// n values of 4 bytes; the size is checked against the data before allocating.
    fn words(&mut self, n: u64) -> Result<&'a [u8], HwError> {
        let bytes = n.checked_mul(4).ok_or_else(|| HwError::Format("count overflow".into()))?;
        if bytes > self.left() as u64 {
            return bad(format!("count {n} is larger than the remaining data"));
        }
        self.take(bytes as usize)
    }
    fn u32s(&mut self, n: u64) -> Result<Vec<u32>, HwError> {
        Ok(self.words(n)?.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
    }
    fn i32s(&mut self, n: u64) -> Result<Vec<i32>, HwError> {
        Ok(self.words(n)?.chunks_exact(4).map(|c| i32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
    }
    fn f32s(&mut self, n: u64) -> Result<Vec<f32>, HwError> {
        Ok(self.words(n)?.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
    }
}

fn rd_u32(s: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([s[at], s[at + 1], s[at + 2], s[at + 3]])
}
fn rd_i32(s: &[u8], at: usize) -> i32 {
    i32::from_le_bytes([s[at], s[at + 1], s[at + 2], s[at + 3]])
}
fn rd_f32(s: &[u8], at: usize) -> f32 {
    f32::from_le_bytes([s[at], s[at + 1], s[at + 2], s[at + 3]])
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Policy {
    Constant,
    Input,
    Event,
    State,
}

#[derive(Debug, Clone)]
pub struct Cell {
    pub name: String,
    pub policy: Policy,
    /// flag bit 0: exact 0/1 bit
    pub bit: bool,
    pub initial: f32,
    pub min: f32,
    pub max: f32,
    /// packed position of the value written back as the next state
    pub next_pos: u32,
}

#[derive(Debug, Clone)]
pub struct Output {
    pub name: String,
    pub pos: u32,
}

/// One layer, validated. Row kinds: 0 affine, 1 reglu, 2 boolean, 3 index.
#[derive(Debug, Clone)]
pub struct Layer {
    pub out_n: usize,
    pub biases: Vec<f32>,
    /// CSR row starts (rows + 1)
    pub offsets: Vec<u32>,
    /// packed value position read by each term (already mapped through the input list)
    pub src: Vec<u32>,
    pub weights: Vec<f32>,
    /// kind of each output row
    pub kinds: Vec<u8>,
    /// reglu: gate row; index: read row (row that holds the index value)
    pub aux: Vec<u32>,
    /// index rows: flags (bit 0 below-zero, bit 1 above-zero)
    pub read_flags: Vec<u8>,
    /// index rows: candidate range in `cands` (start, end)
    pub read_range: Vec<(u32, u32)>,
    pub cands: Vec<u32>,
    /// index rows only: index into read_flags/read_range (u32::MAX for other rows)
    pub read_ix: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct Circuit {
    pub version: u32,
    pub source_count: usize,
    pub value_count: usize,
    pub width: u32,
    /// packed position -> wire number
    pub order: Vec<i32>,
    pub layers: Vec<Layer>,
    pub cells: Vec<Cell>,
    pub outputs: Vec<Output>,
    pub root_count: usize,
}

/// Packed position of a wire; `sorted` holds (wire, pos) sorted by wire.
fn find_pos(sorted: &[(i32, u32)], wire: i32) -> Option<u32> {
    sorted.binary_search_by(|e| e.0.cmp(&wire)).ok().map(|i| sorted[i].1)
}

fn name_at(names: &[u8], start: u32, len: u32) -> Result<String, HwError> {
    let end = (start as u64) + (len as u64);
    if end > names.len() as u64 {
        return bad("name range is outside the name section");
    }
    match std::str::from_utf8(&names[start as usize..end as usize]) {
        Ok(s) => Ok(s.to_string()),
        Err(_) => bad("name is not valid UTF-8"),
    }
}

impl Circuit {
    pub fn from_bytes(b: &[u8]) -> Result<Circuit, HwError> {
        if b.len() < MIN_HEADER {
            return bad("file is shorter than the 64 byte header");
        }
        if &b[0..8] != MAGIC {
            return bad("bad magic (not a handwired circuit file)");
        }
        let version = rd_u32(b, 8);
        if version > KNOWN_VERSION {
            return bad(format!("file version {version} is newer than this reader ({KNOWN_VERSION})"));
        }
        if version == 0 {
            return bad("file version 0 is invalid");
        }
        let header_size = rd_u32(b, 12) as usize;
        if header_size < MIN_HEADER || header_size > b.len() {
            return bad(format!("bad header size {header_size}"));
        }
        let source_count = rd_u32(b, 16) as usize;
        let value_count = rd_u32(b, 20) as usize;
        let width = rd_u32(b, 24);
        let layer_count = rd_u32(b, 28) as usize;
        let cell_count = rd_u32(b, 32) as usize;
        let root_count = rd_u32(b, 36) as usize;
        let output_count = rd_u32(b, 40) as usize;
        let section_count = rd_u32(b, 44) as usize;
        if source_count > value_count {
            return bad("source count is larger than value count");
        }
        if value_count as u64 > width as u64 {
            return bad("value count is larger than wire width");
        }

        // section table
        let table_bytes = (section_count as u64) * 12;
        if (header_size as u64) + table_bytes > b.len() as u64 {
            return bad("section table is outside the file");
        }
        let mut sec: [Option<&[u8]>; 7] = [None; 7];
        for k in 0..section_count {
            let at = header_size + 12 * k;
            let id = rd_u32(b, at);
            let start = rd_u32(b, at + 4) as u64;
            let len = rd_u32(b, at + 8) as u64;
            if start + len > b.len() as u64 {
                return bad(format!("section {id} is outside the file"));
            }
            if (1..=6).contains(&id) {
                if sec[id as usize].is_some() {
                    return bad(format!("section {id} appears twice"));
                }
                sec[id as usize] = Some(&b[start as usize..(start + len) as usize]);
            } // unknown sections are skipped
        }

        // section 1: packed position -> wire
        let s1 = match sec[1] {
            Some(s) => s,
            None => return bad("section 1 (order) is missing"),
        };
        if s1.len() as u64 != (value_count as u64) * 4 {
            return bad("section 1 length does not match value count");
        }
        let order = Cur::new(s1).i32s(value_count as u64)?;
        let mut sorted: Vec<(i32, u32)> = Vec::with_capacity(value_count);
        for (pos, &w) in order.iter().enumerate() {
            if w < 0 || (w as u32) >= width {
                return bad(format!("order entry {pos} has wire {w} outside 0..{width}"));
            }
            if pos < source_count && w as usize != pos {
                return bad("source wires must keep their own number");
            }
            sorted.push((w, pos as u32));
        }
        sorted.sort_unstable();
        if sorted.windows(2).any(|p| p[0].0 == p[1].0) {
            return bad("a wire appears twice in the order section");
        }

        // section 2: roots
        let s2 = match sec[2] {
            Some(s) => s,
            None => return bad("section 2 (roots) is missing"),
        };
        if s2.len() as u64 != (root_count as u64) * 4 {
            return bad("section 2 length does not match root count");
        }
        for r in Cur::new(s2).i32s(root_count as u64)? {
            if find_pos(&sorted, r).is_none() {
                return bad(format!("root wire {r} is not a computed wire"));
            }
        }

        // section 3: layers
        let s3 = match sec[3] {
            Some(s) => s,
            None => return bad("section 3 (layers) is missing"),
        };
        let mut c = Cur::new(s3);
        if c.u32()? as usize != layer_count {
            return bad("layer count differs between header and section 3");
        }
        let mut layers: Vec<Layer> = Vec::new();
        let mut avail: u64 = source_count as u64; // positions < avail may be read
        for li in 0..layer_count {
            let h = c.u32s(8)?;
            let (in_n, out_n, rows, terms, n_reglu, n_bool, n_read) =
                (h[0] as u64, h[1] as u64, h[2] as u64, h[3] as u64, h[4] as u64, h[5] as u64, h[6] as u64);
            if out_n + n_reglu + n_read != rows {
                return bad(format!("layer {li}: rows != outputs + gates + reads"));
            }
            if n_reglu + n_bool + n_read > out_n {
                return bad(format!("layer {li}: more special rows than output rows"));
            }
            let inputs = c.u32s(in_n)?;
            if inputs.iter().any(|&p| (p as u64) >= avail) {
                return bad(format!("layer {li}: input position is not an earlier value"));
            }
            let biases = c.f32s(rows)?;
            let offsets = c.u32s(rows + 1)?;
            if offsets[0] != 0 || offsets[rows as usize] as u64 != terms || offsets.windows(2).any(|p| p[0] > p[1]) {
                return bad(format!("layer {li}: row offsets are not a valid CSR"));
            }
            let cols = c.u32s(terms)?;
            let weights = c.f32s(terms)?;
            let mut src = Vec::with_capacity(cols.len());
            for &col in &cols {
                if (col as u64) >= in_n {
                    return bad(format!("layer {li}: column {col} is outside the input list"));
                }
                src.push(inputs[col as usize]);
            }
            let kinds_raw = c.take(out_n as usize).or_else(|_| bad(format!("layer {li}: kinds are truncated")))?.to_vec();
            let pad = ((4 - (out_n % 4)) % 4) as usize;
            c.take(pad)?;
            let (mut cr, mut cb, mut ci) = (0u64, 0u64, 0u64);
            for &k in &kinds_raw {
                match k {
                    0 => {}
                    1 => cr += 1,
                    2 => cb += 1,
                    3 => ci += 1,
                    _ => return bad(format!("layer {li}: unknown row kind {k}")),
                }
            }
            if cr != n_reglu || cb != n_bool || ci != n_read {
                return bad(format!("layer {li}: row kind counts differ from the header"));
            }
            let mut read_flags = Vec::new();
            let mut read_range = Vec::new();
            let mut cands: Vec<u32> = Vec::new();
            for _ in 0..n_read {
                let flags = c.u32()?;
                let n = c.u32()?;
                if flags & !3 != 0 {
                    return bad(format!("layer {li}: unknown read flags {flags}"));
                }
                if n == 0 {
                    return bad(format!("layer {li}: a read has no candidates"));
                }
                let list = c.u32s(n as u64)?;
                if list.iter().any(|&p| (p as u64) >= avail) {
                    return bad(format!("layer {li}: candidate is not an earlier value"));
                }
                let start = cands.len() as u32;
                cands.extend_from_slice(&list);
                read_flags.push(flags as u8);
                read_range.push((start, cands.len() as u32));
            }
            let n = out_n as usize;
            let mut aux = vec![0u32; n];
            let mut read_ix = vec![u32::MAX; n];
            let (mut kg, mut kr) = (0u32, 0u32);
            for (j, &k) in kinds_raw.iter().enumerate() {
                if k == 1 {
                    aux[j] = (out_n as u32) + kg;
                    kg += 1;
                } else if k == 3 {
                    aux[j] = (out_n as u32) + (n_reglu as u32) + kr;
                    read_ix[j] = kr;
                    kr += 1;
                }
            }
            layers.push(Layer { out_n: n, biases, offsets, src, weights, kinds: kinds_raw, aux, read_flags, read_range, cands, read_ix });
            avail += out_n;
        }
        if c.left() != 0 {
            return bad("section 3 has extra bytes after the last layer");
        }
        if avail != value_count as u64 {
            return bad("source count plus layer outputs differs from value count");
        }

        // names
        let names: &[u8] = sec[6].unwrap_or(&[]);
        if (cell_count > 0 || output_count > 0) && sec[6].is_none() {
            return bad("section 6 (names) is missing");
        }

        // section 4: cells
        let mut cells = Vec::new();
        if cell_count > 0 || sec[4].is_some() {
            let s4 = match sec[4] {
                Some(s) => s,
                None => return bad("section 4 (cells) is missing"),
            };
            if s4.len() as u64 != (cell_count as u64) * 32 {
                return bad("section 4 length does not match cell count");
            }
            if cell_count > source_count {
                return bad("more cells than source wires");
            }
            for i in 0..cell_count {
                let at = i * 32;
                let policy = match s4[at] {
                    0 => Policy::Constant,
                    1 => Policy::Input,
                    2 => Policy::Event,
                    3 => Policy::State,
                    p => return bad(format!("cell {i}: unknown policy {p}")),
                };
                if s4[at + 1] > 1 {
                    return bad(format!("cell {i}: unknown flags"));
                }
                let next = rd_i32(s4, at + 16);
                let next_pos = match find_pos(&sorted, next) {
                    Some(p) => p,
                    None => return bad(format!("cell {i}: next wire {next} is not a computed wire")),
                };
                cells.push(Cell {
                    name: name_at(names, rd_u32(s4, at + 20), rd_u32(s4, at + 24))?,
                    policy,
                    bit: s4[at + 1] & 1 == 1,
                    initial: rd_f32(s4, at + 4),
                    min: rd_f32(s4, at + 8),
                    max: rd_f32(s4, at + 12),
                    next_pos,
                });
            }
        }

        // section 5: outputs
        let mut outputs = Vec::new();
        if output_count > 0 || sec[5].is_some() {
            let s5 = match sec[5] {
                Some(s) => s,
                None => return bad("section 5 (outputs) is missing"),
            };
            if s5.len() as u64 != (output_count as u64) * 12 {
                return bad("section 5 length does not match output count");
            }
            for i in 0..output_count {
                let at = i * 12;
                let w = rd_i32(s5, at);
                let pos = match find_pos(&sorted, w) {
                    Some(p) => p,
                    None => return bad(format!("output {i}: wire {w} is not a computed wire")),
                };
                outputs.push(Output { name: name_at(names, rd_u32(s5, at + 4), rd_u32(s5, at + 8))?, pos });
            }
        }

        Ok(Circuit { version, source_count, value_count, width, order, layers, cells, outputs, root_count })
    }

    pub fn from_file(path: &str) -> Result<Circuit, HwError> {
        let b = std::fs::read(path).map_err(|e| HwError::Format(format!("cannot read {path}: {e}")))?;
        Circuit::from_bytes(&b)
    }

    /// Ordinals (cell indexes) of input cells, in cell order.
    pub fn input_cells(&self) -> Vec<usize> {
        self.cells.iter().enumerate().filter(|(_, c)| c.policy == Policy::Input).map(|(i, _)| i).collect()
    }
}
