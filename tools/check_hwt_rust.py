#!/usr/bin/env python3
"""저장소의 글 회로를 두 번역기로 하나씩 내보내고 결과를 대조한다."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from collections import Counter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out/hwtrust"
MANIFEST = Path("rust/hwcore/Cargo.toml")
SIGNED_ZERO = "러스트만 성공(음의 0 보존)"
LABELS = ("바이트 같음", "실행만 같음", "다름", "둘 다 실패", "한쪽만 실패", SIGNED_ZERO)


def run(args, output=None):
    return subprocess.run(args, stdout=output or subprocess.PIPE, stderr=subprocess.PIPE, check=False)


def failure(result, rust=False):
    text = result.stderr.decode(errors="replace").strip()
    if rust:
        match = re.match(r"(?:format|run) error: (문법|컴파일|실행|파일|내보내기) (.*)", text)
        if match:
            return match.groups()
    else:
        try:
            error = json.loads(result.stdout)["error"]
            at = f"{error['line']}:{error['col']} " if "line" in error else ""
            return error["kind"], at + error["message"]
        except (ValueError, KeyError, TypeError):
            text = text or result.stdout.decode(errors="replace")
    return "도구 오류", text[:300] or f"종료 코드 {result.returncode}"


def byte_diff(a, b):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y:
            return f"{i}번 바이트 {x:02x} / {y:02x}"
    return f"{min(len(a), len(b))}번에서 끝남 (길이 {len(a)} / {len(b)})"


def tick_diff(js, rust):
    for i, (a, b) in enumerate(zip(js, rust), 1):
        if a["tick"] != b["tick"]:
            return f"{i}번째 틱 번호 {a['tick']} / {b['tick']}"
        for key in ("cells", "nextCells", "outputs"):
            x, y = a["bits"][key], b["bits"][key]
            for name in sorted(x.keys() | y.keys()):
                if x.get(name) != y.get(name):
                    return f"{i}틱 {key}[{name}] {x.get(name, '없음')} / {y.get(name, '없음')}"
    if len(js) != len(rust):
        return f"틱 수 {len(js)} / {len(rust)}"
    if not js:
        return "대조할 틱이 없음"
    return ""


def zero_signs(plain, signed):
    """두 파일의 차이가 f32 양의 0에서 음의 0으로 바뀐 자리뿐일 때만 개수를 돌려준다."""
    if len(plain) != len(signed):
        return 0
    count = 0
    for i, (a, b) in enumerate(zip(plain, signed)):
        if a == b:
            continue
        if i % 4 != 3 or b != 0x80 or plain[i-3:i+1] != bytes(4):
            return 0
        count += 1
    return count


def check_zero_export(file, hwrun, work, message):
    # 실패 단계만으로 예외를 허용하지 않는다. JSON을 거친 회로를 같은 러스트로 내보내
    # 부호 비트 이외에 파일의 다른 한 비트라도 바뀌면 일반 실패로 남긴다.
    if message.splitlines() != ["어긋남 1", "JS/Python 부품 목록이 다릅니다."]:
        return 0
    circuit, plain = work / "plain.circuit.json", work / "plain.hwc"
    convert = run(["node", "tools/hw.js", "convert", file, "--to", "circuit", "-o", circuit])
    if convert.returncode or run([hwrun, "--circuit", circuit, "--export", plain]).returncode:
        return 0
    return zero_signs(plain.read_bytes(), (work / "rust.hwc").read_bytes())


def replay_diff(hwrun, binary, work, baseline, direct):
    # 입력이 없으면 저장된 처음값부터 검사한다. 명시된 입력은 원래 틱과 같은 순서로 보낸다.
    rows = []
    initial = baseline["inputSource"].startswith("입력 없음")
    memory = set(baseline["memoryCells"])
    for tick, original in zip(baseline["ticks"], direct):
        row = {} if initial else tick["input"].copy()
        # 자바스크립트의 input 숫자가 잃은 -0은 대조를 마친 현재 칸의 비트에서 복원한다.
        cells = original["bits"]["cells"]
        if isinstance(row, list):
            fields = enumerate(name for name in cells if name not in memory)
        else:
            fields = ((name, name) for name in row)
        for key, name in fields:
            if row[key] == 0 and cells[name] == "0x80000000":
                row[key] = -0.0
        rows.append(row)
    inputs = work / "inputs.json"
    inputs.write_text(json.dumps({"inputs": rows}, ensure_ascii=False), encoding="utf-8")
    replay = run([hwrun, binary, inputs])
    if replay.returncode:
        return replay.stderr.decode(errors="replace").strip() or "다시 읽기 실패"
    return tick_diff(direct, json.loads(replay.stdout)["ticks"])


def compare(file, hwrun, work):
    a, b = work / "js.hwc", work / "rust.hwc"
    js = run(["node", "tools/hw.js", "export", file, "-o", a])
    with (work / "run.json").open("w+b") as output:
        rs = run([hwrun, "--hwt", file, "--export", b], output)
        if js.returncode or rs.returncode:
            left = failure(js) if js.returncode else ("성공", "")
            right = failure(rs, True) if rs.returncode else ("성공", "")
            detail = " / ".join(" ".join(x).strip() for x in (left, right))
            if "도구 오류" in (left[0], right[0]) or js.returncode < 0 or rs.returncode < 0:
                return "다름", detail, 0
            if left[0] == "내보내기" and not rs.returncode:
                signs = check_zero_export(file, hwrun, work, left[1])
                if not signs:
                    return "한쪽만 실패", detail, 0
                kind, detail = SIGNED_ZERO, f"JSON 경유본과 음의 0 부호 {signs}개만 다름"
            elif not js.returncode or not rs.returncode:
                return "한쪽만 실패", detail, 0
            elif left[0] != right[0]:
                return "다름", "실패 종류가 다름 · " + detail, 0
            else:
                return "둘 다 실패", f"{left[0]} / {right[0]} · {right[1]}", 0
        else:
            x, y = a.read_bytes(), b.read_bytes()
            if not x or not y:
                return "다름", "내보낸 파일이 비었습니다", 0
            kind = "바이트 같음" if x == y else "실행만 같음"
            detail = "" if x == y else byte_diff(x, y)
        baseline = run(["node", "tools/hw.js", "run", file])
        if baseline.returncode:
            return "다름", detail + " · " + " ".join(failure(baseline)), 0
        output.seek(0)
        source = json.loads(baseline.stdout)
        direct = json.load(output)["ticks"]
        diff = tick_diff(source["ticks"], direct)
        if diff:
            return "다름", (detail or "바이트 같음") + " · " + diff, 0
        diff = replay_diff(hwrun, b, work, source, direct)
        if diff:
            return "다름", "러스트 .hwc 다시 읽기 · " + diff, 0
        return kind, detail, len(direct)


def report(rows):
    counts = Counter(kind for _, kind, _, _ in rows)
    equal = counts["바이트 같음"] + counts["실행만 같음"]
    summary = f"같음 {equal}/전체 {len(rows)} · {SIGNED_ZERO} {counts[SIGNED_ZERO]} · 둘 다 실패 {counts['둘 다 실패']} · 다름 {counts['다름']} · 한쪽만 실패 {counts['한쪽만 실패']}"
    runs = [n for _, _, _, n in rows if n]
    failures = Counter(message.split(" / ", 1)[0] for _, kind, message, _ in rows if kind == "둘 다 실패")
    reasons = ", ".join(f"{key} {n}개" for key, n in failures.items()) or "없음"
    lines = [summary, "", "# 글 회로 러스트 대조", "",
             "| 전체 수 | " + " | ".join(LABELS) + " |",
             "|" + "---:|" * (len(LABELS) + 1),
             f"| {len(rows)} | " + " | ".join(str(counts[k]) for k in LABELS) + " |", "",
             "같음은 양쪽 내보내기가 모두 성공한 회로만 셉니다. 러스트만 성공한 경우는 별도로 셉니다.",
             "자바스크립트가 부품 대조에서 거부한 회로 중 JSON을 거친 파일과 직접 내보낸 파일의 차이가 f32 음의 0 부호뿐인 경우를 따로 셉니다.",
             "이 회로의 러스트 파일은 `out/hwtrust/signed_zero/` 아래 원본과 같은 경로에 `.hwc`로 남깁니다.",
             f"자바스크립트 실행, 러스트 직접 실행, 러스트 .hwc 다시 읽기의 현재 칸·다음 칸·출력 f32 비트가 {len(runs)}개 파일 {sum(runs)}틱에서 모두 같습니다.",
             f"공통 실패는 {reasons}입니다.",
             "첫 차이는 0번 바이트부터 셉니다. 실패 종류는 자바스크립트 / 러스트 순이며 공통 실패의 줄과 이유는 러스트 기준입니다.", "",
             "| 파일 | 결과 | 첫 차이 또는 실패 종류와 이유 |", "|---|---|---|"]
    for file, kind, message, n in rows:
        if kind != "바이트 같음":
            detail = " ".join(message.split()).replace("|", r"\|")
            if n:
                detail += f" · {n}틱 일치"
            lines.append(f"| `{file}` | {kind} | {detail} |")
    (OUT / "RESULT.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(summary)
    return bool(not equal or failures["내보내기"] or counts["다름"] or counts["한쪽만 실패"])


def main():
    os.chdir(ROOT)
    OUT.mkdir(parents=True, exist_ok=True)
    os.environ.update(TMPDIR=str(OUT), PYTHONDONTWRITEBYTECODE="1")
    subprocess.run(["cargo", "build", "--offline", "-j", "4", "--release", "--bin", "hwrun",
                    "--manifest-path", MANIFEST], check=True)
    hwrun = Path(os.environ.get("CARGO_TARGET_DIR", MANIFEST.parent / "target")) / "release/hwrun"
    files = []
    for folder, dirs, names in os.walk("."):
        dirs[:] = [d for d in dirs if d not in ("out", ".git")]
        files.extend(Path(folder) / f for f in names if f.endswith(".hwt"))
    files.sort()
    rows = []
    for i, file in enumerate(files, 1):
        try:
            with tempfile.TemporaryDirectory(dir=OUT) as work:
                kind, detail, n = compare(file, hwrun, Path(work))
                if kind == SIGNED_ZERO:
                    dest = OUT / "signed_zero" / file.with_suffix(".hwc")
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    (Path(work) / "rust.hwc").replace(dest)
        except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
            kind, detail, n = "다름", f"대조 도구 오류 {exc}", 0
        rows.append((file, kind, detail, n))
        if kind not in ("바이트 같음", "둘 다 실패", SIGNED_ZERO) or i % 20 == 0:
            print(f"{i}/{len(files)} {file} {kind} {detail}".rstrip(), flush=True)
    return report(rows)


if __name__ == "__main__":
    sys.exit(main())
