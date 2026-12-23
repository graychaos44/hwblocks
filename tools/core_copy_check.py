#!/usr/bin/env python3
"""py/handwired_core.py(기준 구현 사본)가 원본(HW_RL_SERVER/scopelib/handwired_core.py, 내부 저장소) 와 같은지 본다.
원본이 없는 기기(새 클론·맥)에서는 건너뜀. 다르면 경고만 한다(원본이 바뀌면 사본을 다시 복사하고 check_all 로 확인)."""
import ast, hashlib, os, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
copy = ROOT / 'py/handwired_core.py'
orig = Path(os.environ.get('HW_CORE_ORIGINAL') or (os.environ.get('HW_RL_SERVER', '/nonexistent') + '/scopelib/handwired_core.py'))
h = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()[:16]
def code_dump(p):
    """문서 글(독스트링)과 주석을 뺀 문법 트리. 사본은 내부 호칭만 바꾼 문서 줄이 달라 바이트는 다를 수 있지만 코드는 같아야 한다."""
    t = ast.parse(p.read_text(encoding='utf-8'))
    for n in ast.walk(t):
        if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and n.body and isinstance(n.body[0], ast.Expr) and isinstance(getattr(n.body[0], 'value', None), ast.Constant) and isinstance(n.body[0].value.value, str):
            n.body = n.body[1:] or [ast.Pass()]
    return ast.dump(t)
if not orig.exists():
    print(f'기준 구현 사본: 원본 없음, 건너뜀 (사본 {h(copy)})')
elif h(orig) == h(copy):
    print(f'기준 구현 사본: 원본과 같음 ({h(copy)})')
elif code_dump(orig) == code_dump(copy):
    print(f'기준 구현 사본: 원본과 코드가 같음(문서 글·주석만 다름, 사본 {h(copy)} / 원본 {h(orig)})')
else:
    print(f'경고: 기준 구현 사본이 원본과 다름 (사본 {h(copy)} / 원본 {h(orig)}). 원본이 바뀌었으면 cp {orig} {copy} 뒤 check_all')

# 원본 규칙 사본(reference/rules) - 바이트 대조
RL = Path(os.environ.get('HW_RL_SERVER', '/nonexistent'))
for name, src in [('connect_four_env.py', 'oss_games/connect_four_env.py'), ('duel_env.py', 'duel_env.py'), ('duel_oracle.py', 'duel_oracle.py')]:
    c, o = ROOT / 'reference/rules' / name, RL / src
    if not o.exists(): print(f'규칙 사본 {name}: 원본 없음, 건너뜀'); continue
    # 사본은 경로 한 줄(sys.path)을 환경변수로 바꿨으므로 그 줄은 빼고 대조
    norm = lambda p: hashlib.sha256(b''.join(l for l in p.read_bytes().splitlines(True) if b'sys.path.insert' not in l)).hexdigest()[:16]
    print(f'규칙 사본 {name}: ' + ('원본과 같음' if norm(c) == norm(o) else f'경고: 원본과 다름. cp {o} {c} 뒤 check_all'))
# duel_net.py - 원본 듀얼망만들기와 가중치 대조(원본·torch 가 있을 때만)
lab = RL / 'scopelib/handwired_lab.py'
if lab.exists():
    try:
        import torch  # noqa: F401
        sys.path[:0] = [str(ROOT / 'reference/rules'), str(RL)]
        import duel_net
        from scopelib import handwired_lab
        for flip in (False, True):
            a = [p.detach() for p in duel_net.듀얼망만들기(flip).parameters()]
            b = [p.detach() for p in handwired_lab.듀얼망만들기(flip).parameters()]
            same = len(a) == len(b) and all(x.shape == y.shape and bool((x == y).all()) for x, y in zip(a, b))
            print(f'duel_net 뒤집기={flip}: ' + ('원본과 가중치 같음' if same else '경고: 원본과 가중치 다름'))
    except ImportError as e:
        print(f'duel_net: torch 없음, 건너뜀 ({e})')
else:
    print('duel_net: 원본 없음, 건너뜀')
sys.exit(0)
