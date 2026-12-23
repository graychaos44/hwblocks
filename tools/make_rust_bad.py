#!/usr/bin/env python3
"""Make broken .hwc variants under out/rust_bad/ from good files in out/ (stdlib only).
bad_*.hwc must be rejected by hwrun with exit 1 (no panic); ok_*.hwc must still load (forward-compat cases).
Reads out/*.hwc only; writes only out/rust_bad/."""
import os, struct, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "out", "rust_bad")
os.makedirs(OUT, exist_ok=True)

def load(name):
    return bytearray(open(os.path.join(ROOT, "out", name + ".hwc"), "rb").read())

def u32(b, at): return struct.unpack_from("<I", b, at)[0]
def put32(b, at, v): struct.pack_into("<I", b, at, v & 0xFFFFFFFF)
def puti32(b, at, v): struct.pack_into("<i", b, at, v)

def layout(b):
    hs = u32(b, 12); nsec = u32(b, 44)
    sec = {}
    for k in range(nsec):
        i, s, l = struct.unpack_from("<III", b, hs + 12 * k)
        sec[i] = (s, l, hs + 12 * k)
    L = {"hs": hs, "nsec": nsec, "sec": sec, "layers": []}
    s3 = sec[3][0]
    pos = s3 + 4
    for _ in range(u32(b, 28)):
        hdr = pos
        in_n, out_n, rows, terms, nr, nb, nrd, _r = struct.unpack_from("<8I", b, pos)
        pos += 32
        d = {"hdr": hdr, "in_n": in_n, "out_n": out_n, "rows": rows, "terms": terms, "nreglu": nr, "nbool": nb, "nread": nrd}
        d["inputs"] = pos; pos += 4 * in_n
        d["bias"] = pos; pos += 4 * rows
        d["off"] = pos; pos += 4 * (rows + 1)
        d["cols"] = pos; pos += 4 * terms
        d["w"] = pos; pos += 4 * terms
        d["kinds"] = pos; pos += out_n + (-out_n) % 4
        d["reads"] = []
        for _k in range(nrd):
            fl, n = struct.unpack_from("<II", b, pos)
            d["reads"].append((pos, n)); pos += 8 + 4 * n
        L["layers"].append(d)
    return L

written = []
def save(name, b):
    with open(os.path.join(OUT, name + ".hwc"), "wb") as f:
        f.write(bytes(b))
    written.append(name)

cf = load("counter_full")
tb = load("table")
Lcf = layout(cf); Ltb = layout(tb)

# --- truncation / header
save("bad_empty", b"")
save("bad_truncated_header", cf[:30])
save("bad_truncated_half", cf[:len(cf) // 2])
save("bad_truncated_last_byte", cf[:-1])
m = bytearray(cf); m[0:8] = b"HWCIRX\0\0"; save("bad_magic", m)
m = bytearray(cf); put32(m, 8, 2); save("bad_version_higher", m)
m = bytearray(cf); put32(m, 8, 0xFFFFFFFF); save("bad_version_max", m)
m = bytearray(cf); put32(m, 8, 0); save("bad_version_zero", m)
m = bytearray(cf); put32(m, 12, 0x7FFFFFF0); save("bad_header_size_huge", m)
m = bytearray(cf); put32(m, 12, 32); save("bad_header_size_small", m)
# --- counts
m = bytearray(cf); put32(m, 20, u32(cf, 20) + 1); save("bad_value_count_plus1", m)
m = bytearray(cf); put32(m, 16, u32(cf, 20) + 5); save("bad_source_count_gt_values", m)
m = bytearray(cf); put32(m, 28, u32(cf, 28) + 1); save("bad_layer_count_header", m)
m = bytearray(cf); put32(m, 32, u32(cf, 32) + 1); save("bad_cell_count_plus1", m)
m = bytearray(cf); put32(m, 40, 0xFFFFFFFF); save("bad_output_count_huge", m)
m = bytearray(cf); put32(m, 36, u32(cf, 36) + 3); save("bad_root_count_plus3", m)
m = bytearray(cf); put32(m, 44, 0x0FFFFFFF); save("bad_section_count_huge", m)
m = bytearray(cf); put32(m, 24, 3); save("bad_width_smaller_than_values", m)
# --- sections
s3 = Lcf["sec"][3]
m = bytearray(cf); put32(m, s3[2] + 8, 0x7FFFFFFF); save("bad_section_len_huge", m)
m = bytearray(cf); put32(m, s3[2] + 4, len(cf) - 2); save("bad_section_start_near_end", m)
m = bytearray(cf); put32(m, Lcf["sec"][2][2], 1); save("bad_section_duplicate_id", m)
m = bytearray(cf); put32(m, Lcf["sec"][1][2], 99); save("bad_section1_missing", m)
m = bytearray(cf); put32(m, Lcf["sec"][6][2], 99); save("bad_names_section_missing", m)
m = bytearray(cf); put32(m, Lcf["sec"][4][2], 99); save("bad_cells_section_missing", m)
# --- order section
o = Lcf["sec"][1][0]
m = bytearray(cf); puti32(m, o + 4 * 5, u32(cf, 24) + 5); save("bad_order_wire_out_of_range", m)
m = bytearray(cf); puti32(m, o + 4 * 5, -1); save("bad_order_wire_negative", m)
m = bytearray(cf); puti32(m, o + 4 * 6, struct.unpack_from("<i", cf, o + 4 * 5)[0]); save("bad_order_wire_duplicate", m)
m = bytearray(cf); puti32(m, o + 0, 1); puti32(m, o + 4, 0); save("bad_order_sources_not_identity", m)
r = Lcf["sec"][2][0]
m = bytearray(cf); puti32(m, r + 4, u32(cf, 24) + 9); save("bad_root_wire_out_of_range", m)
# --- layers
d0 = Lcf["layers"][1]
m = bytearray(cf); put32(m, Lcf["sec"][3][0], u32(cf, 28) - 1); save("bad_layer_count_section", m)
m = bytearray(cf); put32(m, d0["hdr"], 0xFFFFFFFF); save("bad_layer_inputs_huge", m)
m = bytearray(cf); put32(m, d0["hdr"] + 4, 0xFFFFFFFF); save("bad_layer_outputs_huge", m)
m = bytearray(cf); put32(m, d0["hdr"] + 8, d0["rows"] + 1); save("bad_layer_rows_plus1", m)
m = bytearray(cf); put32(m, d0["hdr"] + 12, d0["terms"] + 1); save("bad_layer_terms_plus1", m)
m = bytearray(cf); put32(m, d0["inputs"], 0x7FFFFFFF); save("bad_layer_input_position_far", m)
# an input position that is not yet computed (current layer's own output)
m = bytearray(cf); put32(m, d0["inputs"], u32(cf, 20) - 1); save("bad_layer_input_not_earlier", m)
# column out of range: find a layer with terms
dt = next(d for d in Lcf["layers"] if d["terms"] > 0)
m = bytearray(cf); put32(m, dt["cols"], dt["in_n"]); save("bad_column_out_of_range", m)
m = bytearray(cf); put32(m, dt["cols"], 0xFFFFFFFF); save("bad_column_max", m)
m = bytearray(cf); put32(m, dt["off"] + 4 * dt["rows"], dt["terms"] + 7); save("bad_csr_last_offset", m)
m = bytearray(cf); put32(m, dt["off"], 1); save("bad_csr_first_offset", m)
m = bytearray(cf); put32(m, dt["off"] + 4, dt["terms"] + 1); save("bad_csr_not_monotonic", m)
m = bytearray(cf); m[dt["kinds"]] = 9; save("bad_row_kind_unknown", m)
m = bytearray(cf); m[dt["kinds"]] = 2 if cf[dt["kinds"]] != 2 else 0; save("bad_row_kind_counts", m)
# --- table reads
rd = next(d for d in Ltb["layers"] if d["nread"] > 0)
pos, n = rd["reads"][0]
m = bytearray(tb); puti32(m, pos + 8, u32(tb, 20) + 50); save("bad_candidate_out_of_range", m)
m = bytearray(tb); puti32(m, pos + 8, -3); save("bad_candidate_negative", m)
m = bytearray(tb); put32(m, pos + 4, 0); save("bad_candidate_count_zero", m)
m = bytearray(tb); put32(m, pos + 4, 0xFFFFFFFF); save("bad_candidate_count_huge", m)
m = bytearray(tb); put32(m, pos, 4); save("bad_read_flags_unknown", m)
m = bytearray(tb); put32(m, rd["hdr"] + 24, rd["nread"] + 1); save("bad_read_count_plus1", m)
# --- cells / outputs / names
c4 = Lcf["sec"][4][0]
m = bytearray(cf); puti32(m, c4 + 16, u32(cf, 24) + 100); save("bad_cell_next_wire_out_of_range", m)
m = bytearray(cf); m[c4] = 7; save("bad_cell_policy_unknown", m)
m = bytearray(cf); m[c4 + 1] = 5; save("bad_cell_flags_unknown", m)
m = bytearray(cf); put32(m, c4 + 20, 0x7FFFFFFF); save("bad_cell_name_range", m)
m = bytearray(cf); put32(m, c4 + 24, 0xFFFFFFFF); save("bad_cell_name_length_overflow", m)
n6 = Lcf["sec"][6][0]
m = bytearray(cf); m[n6] = 0xFF; m[n6 + 1] = 0xFE; save("bad_name_not_utf8", m)
c5 = Lcf["sec"][5][0]
m = bytearray(cf); puti32(m, c5, u32(cf, 24) + 100); save("bad_output_wire_out_of_range", m)
m = bytearray(cf); put32(m, c5 + 4, 0x7FFFFFFF); save("bad_output_name_range", m)

# --- must still load (forward compatibility)
# unknown section 77 appended at the end + one more table entry
m = bytearray(cf)
hs = u32(cf, 12); nsec = u32(cf, 44)
extra = b"\x01\x02\x03\x04"
tbl_end = hs + 12 * nsec
body = bytearray(cf[tbl_end:])
shift = 12
# every section start moves by 12 because the table grows
newtbl = bytearray()
for k in range(nsec):
    i, s, l = struct.unpack_from("<III", cf, hs + 12 * k)
    newtbl += struct.pack("<III", i, s + shift, l)
newtbl += struct.pack("<III", 77, len(cf) + shift, len(extra))
out = bytearray(cf[:hs]) + newtbl + body + extra
put32(out, 44, nsec + 1)
save("ok_unknown_section", out)
# longer header (new fields appended by a later writer): 8 extra bytes after the 64 byte header
out = bytearray(cf[:64]) + b"\x00" * 8
for k in range(nsec):
    i, s, l = struct.unpack_from("<III", cf, hs + 12 * k)
    out += struct.pack("<III", i, s + 8, l)
out += cf[tbl_end:]
put32(out, 12, 72)
save("ok_longer_header", out)

print(len(written), "files in", OUT)
