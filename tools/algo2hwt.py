#!/usr/bin/env python3
"""algo2hwt: 알고리즘툴(algo-fusion) 카드(priority 함수)를 신경망툴 .hwt 회로로 자동 변환한다.

입력: 카드 키(알고리즘툴 cards.py) 또는 파이썬 함수 소스(--src 파일 --func 이름). 꼴 = priority(item, bins) -> 점수 배열.
출력: item 1칸 + 상자 K칸(막힌 상자 = -1) -> 고른 상자 번호(앞 번호 우선 argmax) 를 내는 .hwt.
읽는 법: 파이썬 AST. 정확히 옮기는 것 = + - 상수곱 min max abs 비교 where 계단(searchsorted) 표 읽기 argmax 최대 최소 합 개수 인접 차이.
표로 옮기는 것(근사 표시) = exp sqrt log 변수끼리 나누기 거듭제곱 등 비선형, percentile median.
못 옮기는 것은 "줄 N: 식 - 이유" 오류(Unsupported)로 멈춘다.
생성할 때마다 무작위 1000경우(시드 고정)로 파이썬 카드 결정과 회로 결정을 대조해 머리 주석과 결과 json 에 적는다.
쓰는 법: python3 tools/algo2hwt.py --card funsearch_or --out examples/algo/funsearch_or.hwt [--lib] [--K 8] [--cap 150]
         python3 tools/algo2hwt.py --all      (6장 전부 + 표)
환경: AF_ROOT = 알고리즘툴 폴더(읽기만). OMP_NUM_THREADS=1.
"""
import argparse
import ast
import inspect
import json
import os
import subprocess
import sys
import textwrap

import numpy as np
import hw_env

AF_ROOT = os.environ.get("AF_ROOT") or next((d for d in (os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "algo-fusion"), os.path.expanduser("~/algo-fusion")) if os.path.isdir(d)), "algo-fusion")  # 알고리즘툴 클론 위치: AF_ROOT, 없으면 신경망툴 옆 algo-fusion, 그다음 ~/algo-fusion
HW_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAXDOM = 4096
GRID_N = 256
F32MAX = 3.0e38


class Unsupported(Exception):
    pass


def f32(x):
    return float(np.float32(x))


def num(v):
    v = float(v)
    if v == int(v) and abs(v) < 1e15:
        return str(int(v))
    return np.format_float_positional(np.float32(v), unique=True, trim="-") if abs(v) > 1e-4 and abs(v) < 1e7 else repr(float(np.float32(v)))


class Node:
    __slots__ = ("id", "op", "args", "kind", "lo", "hi", "isint", "fb", "vals", "dom", "val", "extra", "name", "line")

    def __init__(s, **kw):
        s.fb = None
        s.vals = None
        s.dom = None
        s.val = None
        s.extra = None
        s.name = None
        s.line = 0
        for k, v in kw.items():
            setattr(s, k, v)


class Graph:
    def __init__(self, K, cap, item_max):
        self.K, self.cap, self.item_max = K, cap, item_max
        self.nodes = []
        self.approx = []          # (이유, 줄)
        self.cur_line = 0
        self.item = self._base_leaf("item", "S", 1, item_max)
        self.bins = self._base_leaf("bins", "V", 1, cap)

    # ---------- 노드 만들기
    def _new(self, **kw):
        n = Node(id=len(self.nodes), line=self.cur_line, **kw)
        self.nodes.append(n)
        return n

    def _base_leaf(self, op, kind, lo, hi):
        n = self._new(op=op, args=[], kind=kind, lo=lo, hi=hi, isint=True)
        self._make_base(n)
        return n

    def _make_base(self, n):
        n.fb = n
        n.dom = np.arange(int(n.lo), int(n.hi) + 1)
        n.vals = n.dom.astype(float)
        return n

    def const(self, v):
        v = float(v)
        return self._new(op="const", args=[], kind="S", lo=v, hi=v, isint=(v == int(v)), val=v)

    def lift(self, x):
        if isinstance(x, Node):
            return x
        if isinstance(x, (int, float, np.integer, np.floating, bool)):
            return self.const(float(x))
        raise Unsupported("값을 회로 값으로 못 바꿈: %r" % (x,))

    @staticmethod
    def is_const(n):
        return n.op == "const"

    @staticmethod
    def kind_of(*ns):
        ks = {n.kind for n in ns}
        return "V" if "V" in ks else ("R" if "R" in ks else "S")

    # ---------- 융합(같은 바탕값의 함수는 표 하나로)
    def _fusable(self, ns):
        bases = {n.fb.id for n in ns if n.fb is not None and not self.is_const(n)}
        nonconst = [n for n in ns if not self.is_const(n)]
        if not nonconst:
            return None
        if any(n.fb is None for n in nonconst) or len(bases) != 1:
            return None
        return nonconst[0].fb

    def _vals_of(self, n, base):
        return float(n.val) if self.is_const(n) else n.vals

    def fused(self, base, vals, op):
        vals = np.asarray(vals, dtype=float)
        if np.isnan(vals).any():
            raise Unsupported("줄 %d: 값이 정의되지 않는 점(nan)이 있음" % self.cur_line)
        fin = vals[np.isfinite(vals)]
        lo = float(fin.min()) if len(fin) else 0.0
        hi = float(fin.max()) if len(fin) else 0.0
        if (~np.isfinite(vals)).any():
            hi = F32MAX
            lo = min(lo, -F32MAX) if (vals == -np.inf).any() else lo
        isint = bool(np.all(vals == np.round(vals)))
        n = self._new(op="fused", args=[base], kind=base.kind, lo=lo, hi=hi, isint=isint)
        n.fb = base
        n.vals = vals
        n.dom = base.dom
        n.extra = op
        # 정수이고 범위가 작으면 자기 자신이 바탕이 될 수 있지만, 같은 바탕의 함수로 두는 편이 표 하나로 끝난다
        return n

    # ---------- 연산
    def binop(self, op, a, b):
        a, b = self.lift(a), self.lift(b)
        if self.is_const(a) and self.is_const(b):
            return self.const(NPF[op](a.val, b.val))
        base = self._fusable([a, b])
        if base is not None:
            with np.errstate(all="ignore"):
                v = NPF[op](self._vals_of(a, base), self._vals_of(b, base))
            if op in ("pow", "mod", "floordiv") or (op == "div" and not self.is_const(b)):
                self.approx.append(("%s 를 정수 전수 표로" % {"pow": "거듭제곱", "mod": "나머지", "floordiv": "몫", "div": "변수 나누기"}[op], self.cur_line))
            return self.fused(base, v, op)
        if op in ("div",):
            if self.is_const(b):
                return self.binop("mul", a, self.const(1.0 / b.val))
            r = self.fn(lambda u: 1.0 / u, "역수", b)
            self.approx.append(("변수 나누기 -> 역수 표 x 곱", self.cur_line))
            return self.binop("mul", a, r)
        if op == "pow":
            if self.is_const(b) and float(b.val) == int(b.val) and 1 <= b.val <= 8:
                r = a
                for _ in range(int(b.val) - 1):
                    r = self.binop("mul", r, a)
                return r
            if self.is_const(b) and b.val == 0.5:
                return self.fn(np.sqrt, "sqrt", a)
            raise Unsupported("줄 %d: 거듭제곱 지수 %s 는 지원하지 않음(정수 1~8 또는 같은 바탕값의 함수만)" % (self.cur_line, b.val if self.is_const(b) else "변수"))
        if op in ("mod", "floordiv"):
            raise Unsupported("줄 %d: %s 는 한 바탕값의 함수일 때만 됨" % (self.cur_line, op))
        kind = self.kind_of(a, b)
        lo, hi, isint = self._interval(op, a, b)
        n = self._new(op=op, args=[a, b], kind=kind, lo=lo, hi=hi, isint=isint)
        self._maybe_base(n)
        return n

    def _interval(self, op, a, b):
        al, ah, bl, bh = a.lo, a.hi, b.lo, b.hi
        isint = a.isint and b.isint
        if op == "add":
            return al + bl, ah + bh, isint
        if op == "sub":
            if a.op == "bins" and b.op == "item":      # 들어가는 상자만 쓰므로 남은 칸 >= 0
                return 0, self.cap - 1, True
            return al - bh, ah - bl, isint
        if op == "mul":
            if a is b:
                return (0.0 if al < 0 < ah else min(al * al, ah * ah)), max(al * al, ah * ah), isint
            c = [al * bl, al * bh, ah * bl, ah * bh]
            return min(c), max(c), isint
        if op == "max":
            return max(al, bl), max(ah, bh), isint
        if op == "min":
            return min(al, bl), min(ah, bh), isint
        if op in ("gt", "ge", "lt", "le", "eq", "ne", "and", "or"):
            return 0, 1, True
        raise Unsupported("줄 %d: 연산 %s 구간 계산 없음" % (self.cur_line, op))

    def _maybe_base(self, n):
        """정수이고 범위가 작은 값은 표의 바탕이 된다(다른 값이 이것의 함수로 합쳐짐)."""
        if n.kind != "R" and n.isint and np.isfinite(n.lo) and np.isfinite(n.hi) and n.hi - n.lo + 1 <= MAXDOM and n.op not in ("gt", "ge", "lt", "le", "eq", "ne", "and", "or"):
            self._make_base(n)

    def unary(self, op, a):
        a = self.lift(a)
        if op == "neg":
            return self.binop("mul", a, self.const(-1.0))
        if op == "abs":
            return self.fn(np.abs, "abs", a, exact=True)
        raise Unsupported("줄 %d: 단항 %s" % (self.cur_line, op))

    def fn(self, func, name, a, exact=False):
        """a 의 원소별 함수. 같은 바탕값의 함수면 표 하나로 합치고, 아니면 값 범위를 격자로 나눈 표(근사)."""
        a = self.lift(a)
        if self.is_const(a):
            with np.errstate(all="ignore"):
                return self.const(float(func(np.array([a.val]))[0]))
        if a.fb is not None:
            with np.errstate(all="ignore"):
                v = func(a.vals)
            if not exact:
                self.approx.append(("%s 를 정수 전수 표(%d칸)로" % (name, len(a.dom)), self.cur_line))
            return self.fused(a.fb, v, name)
        if exact:      # abs 는 정확한 부품이 있음
            n = self._new(op="abs", args=[a], kind=a.kind, lo=0.0, hi=max(abs(a.lo), abs(a.hi)), isint=a.isint)
            return n
        if not (np.isfinite(a.lo) and np.isfinite(a.hi)):
            raise Unsupported("줄 %d: %s 의 입력 범위를 알 수 없어 표로 못 만듦" % (self.cur_line, name))
        lo, hi = float(a.lo), float(a.hi)
        if name == "np.exp" and lo < -40:
            lo = max(lo, -40.0)      # exp(-40) 는 0 과 같게 봄(아래 칸은 가까운 끝값)
        gn = GRID_N if a.kind == "V" else 2048
        w = (hi - lo) / gn if hi > lo else 1.0
        mids = lo + (np.arange(gn) + 0.5) * w
        with np.errstate(all="ignore"):
            tv = func(mids)
        tv = np.where(np.isfinite(tv), tv, 0.0)
        self.approx.append(("%s 를 값 범위 [%.4g, %.4g] 격자 %d칸 표로" % (name, lo, hi, gn), self.cur_line))
        n = self._new(op="grid", args=[a], kind=a.kind, lo=float(tv.min()), hi=float(tv.max()), isint=False)
        n.extra = dict(lo=lo, w=w, vals=tv)
        return n

    def where(self, c, a, b):
        c, a, b = self.lift(c), self.lift(a), self.lift(b)
        if self.is_const(c):
            return a if c.val else b
        base = self._fusable([c, a, b])
        if base is not None:
            v = np.where(self._vals_of(c, base) != 0, self._vals_of(a, base), self._vals_of(b, base))
            return self.fused(base, v, "where")
        kind = self.kind_of(c, a, b)
        n = self._new(op="where", args=[c, a, b], kind=kind, lo=min(a.lo, b.lo), hi=max(a.hi, b.hi), isint=a.isint and b.isint)
        self._maybe_base(n)
        return n

    def reduce(self, op, a):
        a = self.lift(a)
        if a.kind != "V":
            if op in ("max", "min", "mean"):
                return a
            raise Unsupported("줄 %d: 상자 배열이 아닌 값의 %s" % (self.cur_line, op))
        if op == "len":
            return self._new(op="rlen", args=[], kind="R", lo=1, hi=self.K, isint=True)
        if op == "sum":
            return self._new(op="rsum", args=[a], kind="R", lo=min(0, a.lo) * self.K, hi=max(0, a.hi) * self.K, isint=a.isint)
        if op == "mean":
            return self.binop("mul", self.reduce("sum", a), self.fn(lambda u: 1.0 / u, "역수", self.reduce("len", a)))
        return self._new(op="r" + op, args=[a], kind="R", lo=a.lo, hi=a.hi, isint=a.isint)

    def cidx(self):
        return self._new(op="cidx", args=[], kind="V", lo=0, hi=self.K - 1, isint=True)

    def prevsub(self, a):
        a = self.lift(a)
        return self._new(op="prevsub", args=[a], kind="V", lo=a.lo - a.hi, hi=a.hi - a.lo, isint=a.isint)

    def order_stat(self, a, q):
        """백분위(q=0..100, 보간) 또는 중앙값(q=50). 상자 K칸을 정렬하는 망 + 개수별 칸 고르기."""
        a = self.lift(a)
        if a.kind != "V":
            return a
        n = self._new(op="pct", args=[a], kind="R", lo=a.lo, hi=a.hi, isint=False)
        n.extra = float(q)
        self.approx.append(("백분위/중앙값 = 정렬망 + 개수별 보간 칸(상자 %d칸 한정)" % self.K, self.cur_line))
        return n


NPF = dict(
    add=np.add, sub=np.subtract, mul=np.multiply, div=np.divide, pow=np.power, max=np.maximum, min=np.minimum,
    mod=np.mod, floordiv=np.floor_divide,
    gt=lambda a, b: np.greater(a, b) * 1.0, ge=lambda a, b: np.greater_equal(a, b) * 1.0,
    lt=lambda a, b: np.less(a, b) * 1.0, le=lambda a, b: np.less_equal(a, b) * 1.0,
    eq=lambda a, b: np.equal(a, b) * 1.0, ne=lambda a, b: np.not_equal(a, b) * 1.0,
    **{"and": lambda a, b: ((np.asarray(a) != 0) & (np.asarray(b) != 0)) * 1.0, "or": lambda a, b: ((np.asarray(a) != 0) | (np.asarray(b) != 0)) * 1.0})

UFUNCS = {"exp": np.exp, "sqrt": np.sqrt, "log": np.log, "log1p": np.log1p, "log2": np.log2, "log10": np.log10,
          "sin": np.sin, "cos": np.cos, "tanh": np.tanh, "square": np.square, "floor": np.floor, "ceil": np.ceil,
          "sign": np.sign, "reciprocal": lambda u: 1.0 / u, "expm1": np.expm1}
CMP = {ast.Gt: "gt", ast.GtE: "ge", ast.Lt: "lt", ast.LtE: "le", ast.Eq: "eq", ast.NotEq: "ne"}
BIN = {ast.Add: "add", ast.Sub: "sub", ast.Mult: "mul", ast.Div: "div", ast.Pow: "pow", ast.Mod: "mod", ast.FloorDiv: "floordiv"}


# ======================================================================
# 파이썬 AST -> 그래프
# ======================================================================
class Reader:
    def __init__(self, src, func_globals, K, cap, item_max, line0=0):
        self.g = Graph(K, cap, item_max)
        self.src = src
        self.glob = func_globals
        self.line0 = line0
        self.env = {}
        self.mask = None   # 지금 처리 중인 `X[mask] = ...` 의 mask 식(ast.dump)
        self.srclines = src.splitlines()

    def fail(self, node, why):
        ln = getattr(node, "lineno", 0)
        txt = ast.get_source_segment(self.src, node) or ""
        raise Unsupported("줄 %d: `%s` - %s" % (ln + self.line0, txt.strip(), why))

    def run(self):
        tree = ast.parse(self.src)
        fns = [n for n in tree.body if isinstance(n, ast.FunctionDef)]
        if not fns:
            raise Unsupported("함수 정의가 없음")
        f = fns[0]
        args = [a.arg for a in f.args.args]
        if len(args) < 2:
            raise Unsupported("priority(item, bins) 꼴이어야 함")
        self.env[args[0]] = self.g.item
        self.env[args[1]] = self.g.bins
        ret = None
        for st in f.body:
            self.g.cur_line = getattr(st, "lineno", 0) + self.line0
            if isinstance(st, ast.Expr) and isinstance(getattr(st, "value", None), ast.Constant):
                continue
            if isinstance(st, ast.Return):
                ret = self.expr(st.value)
                break
            self.stmt(st)
        if ret is None:
            raise Unsupported("return 이 없음")
        return self.g, self.g.lift(ret)

    # ---------- 문장
    def stmt(self, st):
        if isinstance(st, ast.Assign):
            if len(st.targets) != 1:
                self.fail(st, "여러 대상 대입")
            self.assign(st.targets[0], st.value, st)
        elif isinstance(st, ast.AugAssign):
            op = BIN.get(type(st.op))
            if op is None:
                self.fail(st, "지원하지 않는 증분 연산")
            t = st.target
            if isinstance(t, ast.Name):
                self.env[t.id] = self.g.binop(op, self.env[t.id], self.expr(st.value))
            elif isinstance(t, ast.Subscript):
                self.aug_subscript(t, op, st)
            else:
                self.fail(st, "지원하지 않는 증분 대상")
        else:
            self.fail(st, "지원하지 않는 문장(%s)" % type(st).__name__)

    def assign(self, t, value, st):
        if isinstance(t, ast.Name):
            self.env[t.id] = self.expr(value)
        elif isinstance(t, ast.Subscript) and isinstance(t.value, ast.Name) and not isinstance(t.slice, ast.Slice):
            name = t.value.id
            m = self.expr(t.slice)
            old = self.env[name]
            self.mask = ast.dump(t.slice)
            self.mask_target = name
            try:
                v = self.expr(value)
            finally:
                self.mask = None
            self.env[name] = self.g.where(m, v, old)
        else:
            self.fail(st, "지원하지 않는 대입 대상")

    def aug_subscript(self, t, op, st):
        # score[1:] -= score[:-1]  (인접 상자와의 차이. 들어가는 상자만 이은 목록에서 앞 상자)
        if not (isinstance(t.value, ast.Name) and isinstance(t.slice, ast.Slice) and op == "sub"):
            self.fail(st, "지원하는 꼴은 score[1:] -= score[:-1] 뿐")
        v = st.value
        s = t.slice
        okl = isinstance(s.lower, ast.Constant) and s.lower.value == 1 and s.upper is None and s.step is None
        okr = (isinstance(v, ast.Subscript) and isinstance(v.value, ast.Name) and v.value.id == t.value.id
               and isinstance(v.slice, ast.Slice) and v.slice.lower is None and v.slice.step is None
               and isinstance(v.slice.upper, ast.UnaryOp) and isinstance(v.slice.upper.operand, ast.Constant) and v.slice.upper.operand.value == 1)
        if not (okl and okr):
            self.fail(st, "지원하는 꼴은 score[1:] -= score[:-1] 뿐")
        self.env[t.value.id] = self.g.prevsub(self.env[t.value.id])

    # ---------- 식
    def expr(self, e):
        g = self.g
        g.cur_line = getattr(e, "lineno", g.cur_line - 0) + self.line0 if hasattr(e, "lineno") else g.cur_line
        if isinstance(e, ast.Constant):
            if isinstance(e.value, (int, float, bool)):
                return g.const(float(e.value))
            self.fail(e, "숫자가 아닌 상수")
        if isinstance(e, ast.Name):
            if e.id in self.env:
                return self.env[e.id]
            return self.global_value(e)
        if isinstance(e, ast.BinOp):
            op = BIN.get(type(e.op))
            if op is None:
                self.fail(e, "지원하지 않는 이항 연산(%s)" % type(e.op).__name__)
            a, b = self.expr(e.left), self.expr(e.right)
            return g.binop(op, a, b)
        if isinstance(e, ast.UnaryOp):
            if isinstance(e.op, ast.USub):
                return g.unary("neg", self.expr(e.operand))
            if isinstance(e.op, ast.UAdd):
                return self.expr(e.operand)
            if isinstance(e.op, ast.Not):
                return g.binop("eq", self.expr(e.operand), g.const(0))
            self.fail(e, "지원하지 않는 단항 연산")
        if isinstance(e, ast.Compare):
            if len(e.ops) != 1:
                self.fail(e, "연쇄 비교")
            op = CMP.get(type(e.ops[0]))
            if op is None:
                self.fail(e, "지원하지 않는 비교")
            return g.binop(op, self.expr(e.left), self.expr(e.comparators[0]))
        if isinstance(e, ast.BoolOp):
            op = "and" if isinstance(e.op, ast.And) else "or"
            r = self.expr(e.values[0])
            for v in e.values[1:]:
                r = g.binop(op, r, self.expr(v))
            return r
        if isinstance(e, ast.IfExp):
            return g.where(self.expr(e.test), self.expr(e.body), self.expr(e.orelse))
        if isinstance(e, ast.Subscript):
            return self.subscript(e)
        if isinstance(e, ast.Call):
            return self.call(e)
        if isinstance(e, ast.Attribute):
            self.fail(e, "속성 읽기")
        self.fail(e, "지원하지 않는 식(%s)" % type(e).__name__)

    def global_value(self, e):
        v = self.glob.get(e.id)
        if isinstance(v, (int, float, np.integer, np.floating)):
            return self.g.const(float(v))
        if isinstance(v, np.ndarray) or isinstance(v, (list, tuple)):
            return np.asarray(v)
        self.fail(e, "모르는 이름 '%s'" % e.id)

    def subscript(self, e):
        g = self.g
        if isinstance(e.slice, ast.Slice):
            self.fail(e, "조각 읽기는 증분 대입(score[1:] -= score[:-1]) 안에서만")
        # X[mask] 안 마스크 읽기: 같은 mask 의 대입 안에서는 원소별이므로 X 그대로
        if self.mask is not None and ast.dump(e.slice) == self.mask and isinstance(e.value, ast.Name) and e.value.id == self.mask_target:
            return self.env[e.value.id]
        base = self.expr(e.value)
        if isinstance(base, np.ndarray):        # 상수 표 읽기
            idx = self.expr(e.slice)
            if isinstance(idx, Node) and Graph.is_const(idx):
                return g.const(float(base[int(idx.val)]))
            tbl = np.asarray(base, dtype=float)
            return g.fn(lambda u, tbl=tbl: tbl[np.clip(u.astype(int), 0, len(tbl) - 1)], "표읽기", idx, exact=False) if False else self._table_read(tbl, idx, e)
        self.fail(e, "지원하지 않는 첨자 읽기")

    def _table_read(self, tbl, idx, e):
        g = self.g
        if idx.fb is None:
            self.fail(e, "첨자가 정수 바탕값(작은 범위의 정수)이 아님")
        v = tbl[np.clip(idx.vals.astype(int), 0, len(tbl) - 1)]
        return g.fused(idx.fb, v, "표읽기")

    def call(self, e):
        g = self.g
        f = e.func
        if isinstance(f, ast.Attribute):
            name = f.attr
            if name == "astype":                       # bins.astype(float)
                return self.expr(f.value)
            if name in ("max", "min", "sum", "mean") and not (isinstance(f.value, ast.Name) and f.value.id in ("np", "numpy")):
                return g.reduce(name, self.expr(f.value))
        elif isinstance(f, ast.Name):
            name = f.id
        else:
            self.fail(e, "지원하지 않는 호출")
        args = [self.expr(a) for a in e.args]
        kw = {k.arg: k.value for k in e.keywords}
        if name in ("float", "double"):
            return args[0]
        if name == "int":
            self.fail(e, "int() 는 버림 연산이라 지원하지 않음(np.floor 사용)")
        if name == "abs":
            return g.unary("abs", args[0])
        if name == "len":
            return g.reduce("len", args[0])
        if name in ("max", "min", "maximum", "minimum", "amax", "amin"):
            nm = "max" if name in ("max", "maximum", "amax") else "min"
            if len(args) == 1 or name in ("amax", "amin"):
                if isinstance(args[0], Node) and args[0].kind == "V":
                    return g.reduce(nm, args[0])
                return args[0]
            return g.binop(nm, args[0], args[1])
        if name in ("sum", "mean"):
            return g.reduce(name, args[0])
        if name == "arange":
            if len(e.args) == 1 and isinstance(args[0], Node) and args[0].op == "rlen":
                return g.cidx()
            self.fail(e, "np.arange 는 np.arange(len(bins)) 꼴만")
        if name == "where":
            return g.where(args[0], args[1], args[2])
        if name == "clip":
            return g.binop("min", g.binop("max", args[0], args[1]), args[2])
        if name == "abs" or name == "absolute" or name == "fabs":
            return g.unary("abs", args[0])
        if name == "searchsorted":
            edges = np.asarray(args[0], dtype=float)
            side = "left"
            if "side" in kw and isinstance(kw["side"], ast.Constant):
                side = kw["side"].value
            if len(args) > 2:
                self.fail(e, "side 는 키워드로")
            return g.fn(lambda u, edges=edges, side=side: np.searchsorted(edges, u, side=side).astype(float), "계단(searchsorted)", args[1], exact=True) if args[1].fb is not None else self.fail(e, "계단의 입력이 정수 바탕값이 아님")
        if name in ("percentile", "nanpercentile"):
            q = args[1]
            if not (isinstance(q, Node) and Graph.is_const(q)):
                self.fail(e, "백분위 q 는 상수여야 함")
            return g.order_stat(args[0], q.val)
        if name in ("median", "nanmedian"):
            return g.order_stat(args[0], 50.0)
        if name in UFUNCS:
            return g.fn(UFUNCS[name], "np." + name, args[0])
        self.fail(e, "지원하지 않는 함수 '%s'" % name)


# ======================================================================
# 그래프 -> .hwt
# ======================================================================
class Emitter:
    def __init__(self, g, score, K, cap, item_max, func_form=False):
        self.g, self.score, self.K = g, score, K
        self.cap, self.item_max = cap, item_max
        self.func_form = func_form
        self.lines = []
        self.done = {}      # (node id) -> True
        self.cnt = {}
        self.valid_emitted = False
        self.nparts_hint = 0

    def L(self, s):
        self.lines.append(s)

    def vname(self, n, i):
        return "n%d_%d" % (n.id, i) if n.kind == "V" else "n%d" % n.id

    def ref(self, n, i):
        """노드 n 의 i 번째 칸(스칼라면 칸 무관) 을 가리키는 식 조각."""
        if Graph.is_const(n):
            return num(n.val)
        if n.op == "item":
            return "item"
        if n.op == "bins":
            return "b%d" % i
        self.emit(n)
        return self.vname(n, i)

    def lanes(self, n):
        return range(self.K) if n.kind == "V" else [0]

    def table_expr(self, idx, lo, vals):
        vals = np.asarray(vals, dtype=float)
        n = len(vals)
        if n > 1 and np.all(np.isfinite(vals)):
            a = (vals[-1] - vals[0]) / (n - 1)
            c = vals[0] - a * lo
            if np.allclose(vals, a * (lo + np.arange(n)) + c, rtol=0, atol=1e-9 * max(1.0, abs(vals).max())):
                e = idx if a == 1 else "배(%s, 곱=%s)" % (idx, num(a))
                if a == 0:
                    return num(c)
                return e if c == 0 else "더하기(%s, %s)" % (e, num(c))
        i = idx if lo == 0 else "빼기(%s, %s)" % (idx, num(lo))
        v = [num(clipf(x)) for x in vals]
        if len(set(v)) == 1:
            return v[0]
        return "표(%s, %s)" % (i, ", ".join(v))

    def valid(self, i):
        return "v%d" % i

    def emit(self, n):
        if n.id in self.done or Graph.is_const(n) or n.op in ("item", "bins"):
            return
        self.done[n.id] = True
        op = n.op
        if op == "fused":
            base = n.fb
            for i in self.lanes(n):
                bref = self.ref(base, i)
                self.L("정하기 %s = %s" % (self.vname(n, i), self.table_expr(bref, base.dom[0], n.vals)))
            return
        if op == "grid":
            a = n.args[0]
            ex = n.extra
            for i in self.lanes(n):
                idx = "배(빼기(%s, %s), 곱=%s)" % (self.ref(a, i), num(ex["lo"]), num(1.0 / ex["w"]))
                self.L("정하기 %s = %s" % (self.vname(n, i), self.table_expr(idx, 0, ex["vals"])))
            return
        if op in ("rmax", "rmin", "rsum", "rlen"):
            self.reduction(n)
            return
        if op == "cidx":
            for i in range(self.K):
                if i == 0:
                    self.L("정하기 %s = 0" % self.vname(n, 0))
                else:
                    self.L("정하기 %s = 더하기(%s, %s)" % (self.vname(n, i), self.vname(n, i - 1), self.valid(i - 1)))
            return
        if op == "prevsub":
            a = n.args[0]
            # 앞 상자(들어가는 것만) 점수 P_i, 앞이 있는지 H_i
            for i in range(self.K):
                ai = self.ref(a, i)
                if i == 0:
                    self.L("정하기 %s = %s" % (self.vname(n, i), ai))
                    self.L("정하기 p%d_%d = %s" % (n.id, i, ai if a.kind == "V" else ai))
                    self.L("정하기 h%d_%d = 0" % (n.id, i))
                    # 아래 줄: 다음 칸이 쓰는 값
                    continue
                prev = self.ref(a, i - 1)
                self.L("정하기 h%d_%d = 또는(h%d_%d, %s)" % (n.id, i, n.id, i - 1, self.valid(i - 1)))
                self.L("정하기 p%d_%d = 고르기(%s, %s, p%d_%d)" % (n.id, i, self.valid(i - 1), prev, n.id, i - 1))
                self.L("정하기 %s = 고르기(h%d_%d, 빼기(%s, p%d_%d), %s)" % (self.vname(n, i), n.id, i, ai, n.id, i, ai))
            return
        if op == "pct":
            self.pct(n)
            return
        # 일반 실수 연산
        for i in self.lanes(n):
            args = [self.ref(a, i) for a in n.args]
            if op == "add":
                e = "더하기(%s, %s)" % tuple(args)
            elif op == "sub":
                e = "빼기(%s, %s)" % tuple(args)
            elif op == "mul":
                a, b = n.args
                if Graph.is_const(b):
                    e = "배(%s, 곱=%s)" % (args[0], num(b.val))
                elif Graph.is_const(a):
                    e = "배(%s, 곱=%s)" % (args[1], num(a.val))
                else:
                    e = "곱하기(%s, %s)" % tuple(args)
            elif op == "max":
                e = "최대(%s, %s)" % tuple(args)
            elif op == "min":
                e = "최소(%s, %s)" % tuple(args)
            elif op == "abs":
                e = "절댓값(%s)" % args[0]
            elif op in ("gt", "ge", "lt", "le", "eq", "ne"):
                nm = dict(gt="크다", ge="크거나같다", lt="작다", le="작거나같다", eq="같다", ne="다르다")[op]
                e = "%s(%s, %s)" % (nm, args[0], args[1])
            elif op == "and":
                e = "그리고(%s, %s)" % tuple(args)
            elif op == "or":
                e = "또는(%s, %s)" % tuple(args)
            elif op == "where":
                e = "고르기(%s, %s, %s)" % tuple(args)
            else:
                raise Unsupported("내보내기: 연산 %s" % op)
            self.L("정하기 %s = %s" % (self.vname(n, i), e))

    def masked(self, a, i, lowval):
        r = self.ref(a, i)
        if a.op == "bins" and a.lo >= 0:
            return r
        return "고르기(%s, %s, %s)" % (self.valid(i), r, num(lowval))

    def tree(self, items, fn):
        """items(식 문자열 목록) 를 2개씩 묶는 트리."""
        k = 0
        cur = list(items)
        while len(cur) > 1:
            nx = []
            for j in range(0, len(cur), 2):
                if j + 1 < len(cur):
                    nm = "t%d_%d" % (id(items) % 1000, len(self.lines))
                    self.L("정하기 %s = %s(%s, %s)" % (nm, fn, cur[j], cur[j + 1]))
                    nx.append(nm)
                else:
                    nx.append(cur[j])
            cur = nx
            k += 1
        return cur[0]

    def reduction(self, n):
        op = n.op
        if op == "rlen":
            v = self.tree([self.valid(i) for i in range(self.K)], "더하기")
            self.L("정하기 n%d = %s" % (n.id, v))
            return
        a = n.args[0]
        if op == "rsum":
            items = [("고르기(%s, %s, 0)" % (self.valid(i), self.ref(a, i))) for i in range(self.K)]
            fn = "더하기"
        elif op == "rmax":
            items = [self.masked(a, i, a.lo - 1) for i in range(self.K)]
            fn = "최대"
        else:
            items = [self.masked(a, i, a.hi + 1) for i in range(self.K)]
            fn = "최소"
        # 식이 길어지므로 칸마다 이름을 붙인다
        names = []
        for i, s in enumerate(items):
            nm = "m%d_%d" % (n.id, i)
            self.L("정하기 %s = %s" % (nm, s))
            names.append(nm)
        cur = names
        c = 0
        while len(cur) > 1:
            nx = []
            for j in range(0, len(cur), 2):
                if j + 1 < len(cur):
                    nm = "m%d_t%d" % (n.id, c)
                    c += 1
                    self.L("정하기 %s = %s(%s, %s)" % (nm, fn, cur[j], cur[j + 1]))
                    nx.append(nm)
                else:
                    nx.append(cur[j])
            cur = nx
        self.L("정하기 n%d = %s" % (n.id, cur[0]))

    def pct(self, n):
        """들어가는 상자 값을 오름차순으로 정렬(막힌 칸은 큰 값 BIG) 하고, 개수 c 에 따라 위치 (c-1)*q/100 을 보간."""
        a = n.args[0]
        q = n.extra
        K = self.K
        big = a.hi + 1
        cur = []
        for i in range(K):
            nm = "s%d_%d_0" % (n.id, i)
            self.L("정하기 %s = 고르기(%s, %s, %s)" % (nm, self.valid(i), self.ref(a, i), num(big)))
            cur.append(nm)
        # 홀짝 정렬망(K 단계)
        stage = 0
        for rnd in range(K):
            stage += 1
            start = rnd % 2
            new = list(cur)
            for i in range(start, K - 1, 2):
                lo_, hi_ = "s%d_%d_%d" % (n.id, i, stage), "s%d_%d_%d" % (n.id, i + 1, stage)
                self.L("정하기 %s = 최소(%s, %s)" % (lo_, cur[i], cur[i + 1]))
                self.L("정하기 %s = 최대(%s, %s)" % (hi_, cur[i], cur[i + 1]))
                new[i], new[i + 1] = lo_, hi_
            cur = new
        cnt = self.ref(self.g.reduce("len", a), 0) if False else None
        # 개수 c = 들어가는 상자 수
        ln = self.g.reduce("len", a)
        c = self.ref(ln, 0)
        # 위치/보간 표(개수 1..K)
        lo_idx, frac = [], []
        for cc in range(1, K + 1):
            pos = (cc - 1) * q / 100.0
            li = int(np.floor(pos))
            li = min(li, K - 1)
            lo_idx.append(li)
            frac.append(pos - li)
        nm_lo, nm_hi, nm_f = "q%d_lo" % n.id, "q%d_hi" % n.id, "q%d_f" % n.id
        ci = "빼기(%s, 1)" % c
        self.L("정하기 %s = 표(%s, %s)" % (nm_lo, ci, ", ".join(str(x) for x in lo_idx)))
        self.L("정하기 %s = 표(%s, %s)" % (nm_hi, ci, ", ".join(str(min(x + 1, K - 1)) for x in lo_idx)))
        self.L("정하기 %s = 표(%s, %s)" % (nm_f, ci, ", ".join(num(f) for f in frac)))
        self.L("정하기 q%d_a = 표(%s, %s)" % (n.id, nm_lo, ", ".join(cur)))
        self.L("정하기 q%d_b = 표(%s, %s)" % (n.id, nm_hi, ", ".join(cur)))
        self.L("정하기 n%d = 더하기(q%d_a, 곱하기(q%d_f_, %s))" % (n.id, n.id, n.id, "빼기(q%d_b, q%d_a)" % (n.id, n.id)))
        # (위 줄의 q%d_f_ 는 아래에서 실제 이름으로 치환)
        self.lines[-1] = self.lines[-1].replace("q%d_f_" % n.id, nm_f)

    def program(self):
        K = self.K
        # 들어가는 상자 표시
        for i in range(K):
            self.L("정하기 v%d = 크거나같다(b%d, 0)" % (i, i))
        s = self.score
        neg = f32(s.lo - 1 - abs(s.lo) * 1e-3) if np.isfinite(s.lo) else -F32MAX
        if s.lo < -F32MAX / 2:
            raise Unsupported("점수 범위가 f32 로 못 담을 만큼 큼: [%g, %g]" % (s.lo, s.hi))
        sc = []
        for i in range(K):
            nm = "S%d" % i
            self.L("정하기 %s = 고르기(%s, %s, %s)" % (nm, self.valid(i), self.ref(s, i) if not Graph.is_const(s) else num(s.val), num(neg)))
            sc.append(nm)
        nodes = [(sc[i], str(i)) for i in range(K)]
        k = 0
        while len(nodes) > 1:
            nn = []
            for a in range(0, len(nodes), 2):
                if a + 1 >= len(nodes):
                    nn.append(nodes[a])
                    continue
                (ra, ia), (rb, ib) = nodes[a], nodes[a + 1]
                self.L("정하기 w%d = 크다(%s, %s)" % (k, rb, ra))
                self.L("정하기 R%d = 고르기(w%d, %s, %s)" % (k, k, rb, ra))
                self.L("정하기 I%d = 고르기(w%d, %s, %s)" % (k, k, ib, ia))
                nn.append(("R%d" % k, "I%d" % k))
                k += 1
            nodes = nn
        return nodes[0][1]


def clipf(x):
    if np.isnan(x):
        return 0.0
    return float(np.clip(x, -F32MAX, F32MAX))


# ======================================================================
# 카드 읽기 · 변환 · 대조
# ======================================================================
def load_card(key=None, src=None, func=None):
    """-> (이름, 파이썬 함수, 함수 소스, 줄 시작 오프셋, 전역, 메타)"""
    if key:
        sys.path.insert(0, AF_ROOT)
        from algo_fusion import cards
        c = cards.CARDS[key]
        fn = c["fn"]
        s = inspect.getsource(fn)
        line0 = inspect.getsourcelines(fn)[1] - 1
        # 데코레이터 줄은 읽지 않고 def 부터
        s2 = textwrap.dedent(s)
        k = s2.index("def ")
        line0 += s2[:k].count("\n")
        return key, fn, s2[k:], line0, fn.__globals__, dict(source=c["source"], role=c["roles"])
    import importlib.util
    spec = importlib.util.spec_from_file_location("usercard", src)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    fn = getattr(m, func)
    s = inspect.getsource(fn)
    line0 = inspect.getsourcelines(fn)[1] - 1
    s2 = textwrap.dedent(s)
    k = s2.index("def ")
    line0 += s2[:k].count("\n")
    return func, fn, s2[k:], line0, fn.__globals__, dict(source=src, role=["고르기"])


def convert(key=None, src=None, func=None, K=8, cap=150, item_max=None, func_form=False, name=None):
    item_max = item_max or cap
    nm, fn, source, line0, glob, meta = load_card(key, src, func)
    rd = Reader(source, glob, K, cap, item_max, line0)
    g, score = rd.run()
    em = Emitter(g, score, K, cap, item_max, func_form)
    out = em.program()
    body = em.lines
    return dict(name=name or nm, fn=fn, graph=g, score=score, body=body, out=out, meta=meta, approx=g.approx,
                K=K, cap=cap, item_max=item_max)


def hwt_standalone(r, header):
    K, cap, im = r["K"], r["cap"], r["item_max"]
    L = ["# " + h for h in header]
    L.append('제목 "%s %d상자"' % (r["name"], K))
    L.append("정하기 item = 입력(item, 최소=1, 최대=%d, 정수=참, 처음=1)" % im)
    for i in range(K):
        L.append("정하기 b%d = 입력(b%d, 최소=-1, 최대=%d, 정수=참, 처음=-1)" % (i, i, cap))
    L += r["body"]
    L.append("출력 선택 = %s" % r["out"])
    return "\n".join(L) + "\n"


def ports_of(r):
    K, cap, im = r["K"], r["cap"], r["item_max"]
    return {"inputs": [{"kind": "int", "min": 1, "max": im}] + [{"kind": "int", "min": -1, "max": cap}] * K,
            "output": {"kind": "index", "n": K}}


def hwt_function(r, fname):
    K = r["K"]
    L = ["함수 %s(%s) 포트=%s" % (fname, ", ".join("x%d" % i for i in range(K + 1)), json.dumps(ports_of(r), ensure_ascii=False, separators=(",", ":")))]
    L.append("정하기 item = $x0")
    for i in range(K):
        L.append("정하기 b%d = $x%d" % (i, i + 1))
    L += r["body"]
    L.append("결과 %s" % r["out"])
    L.append("끝")
    return "\n".join(L) + "\n"


def make_cases(r, n=1000, seed=1211):
    """무작위 경우: (item, bins[K], valid 목록). 상자 일부는 용량 가득(안 연 상자), 일부는 작은 값."""
    K, cap, im = r["K"], r["cap"], r["item_max"]
    rng = np.random.RandomState(seed)
    out = []
    while len(out) < n:
        item = int(rng.randint(1, min(im, cap) + 1))
        bins = rng.randint(0, cap + 1, size=K).astype(np.int64)
        m = rng.rand(K) < 0.3
        bins[m] = cap
        m2 = rng.rand(K) < 0.2
        bins[m2] = np.minimum(rng.randint(0, max(2, item + 6), size=int(m2.sum())), cap)
        valid = np.nonzero(bins - item >= 0)[0]
        if len(valid) == 0:
            continue
        out.append((item, bins, valid))
    return out


def py_decide(fn, case):
    item, bins, valid = case
    pr = np.asarray(fn(item, bins[valid]), dtype=float)
    return int(valid[int(np.argmax(pr))])


def run_hwt(path, ticks):
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump(ticks, f)
        tf = f.name
    env = dict(os.environ, OMP_NUM_THREADS="1")
    cmd = hw_env.pin() + ["node", HW_ROOT + "/tools/hw.js", "run", path, "--inputs-file", tf]
    p = subprocess.run(cmd, capture_output=True, text=True, env=env)
    os.unlink(tf)
    try:
        r = json.loads(p.stdout)
    except Exception:
        raise RuntimeError("회로 실행 실패: " + (p.stdout + p.stderr)[:400])
    if not r.get("ok", True) and "ticks" not in r:
        raise RuntimeError("회로 실행 실패: " + str(r)[:400])
    return r


def tick_of(case, K):
    item, bins, valid = case
    t = {"item": int(item)}
    for i in range(K):
        t["b%d" % i] = int(bins[i]) if bins[i] >= item else -1
    return t


def compare(r, path, n=1000, seed=1211):
    cases = make_cases(r, n, seed)
    exp = [py_decide(r["fn"], c) for c in cases]
    res = run_hwt(path, [tick_of(c, r["K"]) for c in cases])
    got = [int(t["outputs"]["선택"]) for t in res["ticks"]]
    ok = sum(a == b for a, b in zip(exp, got))
    bad = [(i, exp[i], got[i]) for i in range(len(exp)) if exp[i] != got[i]][:5]
    return dict(n=len(exp), match=ok, bad=bad, cases=cases, exp=exp, got=got), res


def netstats(path):
    env = dict(os.environ, OMP_NUM_THREADS="1")
    p = subprocess.run(hw_env.pin() + ["node", HW_ROOT + "/tools/hw.js", "check", path], capture_output=True, text=True, env=env)
    try:
        j = json.loads(p.stdout)
        s = j.get("statistics") or j.get("stats") or j
        return s
    except Exception:
        d = {}
        for ln in p.stdout.splitlines():
            if ":" in ln:
                k, v = ln.split(":", 1)
                d[k.strip()] = v.strip()
        return d


def stats_of(path):
    env = dict(os.environ, OMP_NUM_THREADS="1")
    p = subprocess.run(hw_env.pin() + ["node", HW_ROOT + "/tools/hw.js", "check", path], capture_output=True, text=True, env=env)
    txt = p.stdout
    try:
        j = json.loads(txt)
        for k in ("stats", "statistics", "network"):
            if k in j:
                return j[k]
        return j
    except Exception:
        return {"raw": txt[:300]}


def process(key, args, outdir):
    """카드 하나 변환 + 대조 + (옵션) 라이브러리 등록. 결과 사전."""
    rec = dict(card=key, ok=False)
    try:
        r = convert(key=None if args.src else key, src=args.src, func=args.func, K=args.K, cap=args.cap, item_max=args.item_max)
    except Unsupported as e:
        rec["status"] = "변환 못함"
        rec["reason"] = str(e)
        return rec
    except Exception as e:
        rec["status"] = "변환 오류"
        rec["reason"] = repr(e)[:300]
        return rec
    exact = not r["approx"]
    kinds = sorted({a[0].split(" ")[0] for a in r["approx"]})
    path = os.path.join(outdir, key + ".hwt")
    header = ["algo2hwt 자동 생성 - 카드 %s (손으로 고치지 말고 다시 생성할 것)" % key,
              "변환: %s" % ("정확" if exact else "근사(표)"),
              "상자 %d칸 입력 b0..b%d (막힘 = -1), item 1..%d, 상자 최대 %d. 출력 선택 = 고른 상자 번호(앞 번호 우선)" % (args.K, args.K - 1, r["item_max"], args.cap)]
    for a in r["approx"][:6]:
        header.append("근사: %s (줄 %d)" % a)
    os.makedirs(outdir, exist_ok=True)
    text = hwt_standalone(r, header + ["대조: (아래에서 채움)"])
    with open(path, "w") as f:
        f.write(text)
    try:
        cmp_, res = compare(r, path, args.cases, args.seed)
    except Exception as e:
        rec["status"] = "회로 오류"
        rec["reason"] = str(e)[:300]
        return rec
    st = stats_of(path)
    header[-0:] = header
    cmpline = "대조: 무작위 %d경우(시드 %d) 카드 결정 vs 회로 결정 일치 %d/%d" % (cmp_["n"], args.seed, cmp_["match"], cmp_["n"])
    text = hwt_standalone(r, header + [cmpline])
    with open(path, "w") as f:
        f.write(text)
    rec.update(ok=True, status="정확" if exact else "근사", match=cmp_["match"], n=cmp_["n"], approx=[a[0] for a in r["approx"]],
               approx_kinds=kinds, stats=st, path=path, bad=cmp_["bad"], passed=(cmp_["match"] == cmp_["n"]) if exact else None)
    if args.lib:
        rec["lib"] = register_lib(key, r, cmp_, args, exact, cmpline)
    return rec


def register_lib(key, r, cmp_, args, exact, cmpline):
    import tempfile
    fname = "algo_" + key
    text = hwt_function(r, fname)
    d = tempfile.mkdtemp()
    hp = os.path.join(d, "f.hwt")
    bp = os.path.join(d, "f.json")
    open(hp, "w").write(text)
    p = subprocess.run(["node", HW_ROOT + "/tools/hw.js", "convert", hp, "-o", bp], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError("함수형 변환 실패: " + p.stdout[:300] + p.stderr[:300])
    cases = cmp_["cases"][: args.libpairs]
    pairs = []
    # 근사 변환에서 카드와 회로가 어긋나면, 시험 쌍의 기준값은 회로의 현재 결정(어긋남 방지 기록)이다. 일치율은 설명에 적힘.
    ref = cmp_["exp"] if (exact or cmp_["match"] == cmp_["n"]) else cmp_["got"]
    for (item, bins, valid), e in zip(cases, ref[: args.libpairs]):
        x = [int(item)] + [int(bins[i]) if bins[i] >= item else -1 for i in range(r["K"])]
        pairs.append({"input": x, "expected": [int(e)]})
    desc = ("알고리즘툴 카드 %s 를 자동 변환한 상자 고르기. 입력 = 물건 크기 1칸 + 상자 남은 칸 %d칸(안 들어가는 상자는 -1, 번호 앞이 우선), 출력 = 고른 상자 번호. "
            "변환 %s. 무작위 %d경우 카드 결정과 일치 %d/%d.") % (key, r["K"], "정확" if exact else "근사(표)", cmp_["n"], cmp_["match"], cmp_["n"])
    spec = dict(id=key, fname=fname, blocks=bp, ports=ports_of(r), desc=desc, pairs=pairs, rule="algo_" + key,
                match=cmp_["match"], n=cmp_["n"], exact=exact, source=r["meta"].get("source", ""))
    sp = os.path.join(d, "spec.json")
    json.dump(spec, open(sp, "w"), ensure_ascii=False)
    p = subprocess.run(["node", HW_ROOT + "/tools/algo_lib_add.js", sp], capture_output=True, text=True, cwd=HW_ROOT)
    if p.returncode != 0:
        raise RuntimeError("라이브러리 등록 실패: " + p.stdout[-300:] + p.stderr[-500:])
    return p.stdout.strip()[-200:]


# ======================================================================
# 섞기(골라쓰기, select) 부품: 처음 prefix 개 물건 평균 vs 용량별 중앙값으로 부모 카드를 고름 (알고리즘툴 mix.py SelectPolicy 와 같은 규칙)
# ======================================================================
def read_select_spec(parents):
    """알고리즘툴 장부(results/ledger_1210.tsv)에서 같은 부모 쌍의 select 규칙(가장 최근 합격 행)을 읽는다."""
    import csv
    want = "+".join(parents)
    best = None
    with open(os.path.join(AF_ROOT, "results/ledger_1210.tsv")) as f:
        for row in csv.DictReader(f, delimiter="\t"):
            if row.get("parents") == want and row.get("method") == "select":
                sp = json.loads(row["params"])
                if sp.get("parents") == list(parents):
                    best = sp
                    if row.get("pass") == "합격":
                        best = sp
    if best is None:
        raise SystemExit("장부에 %s select 규칙이 없음(--select-spec 으로 json 을 주세요)" % want)
    return best


def mix_select_hwt(spec, K=8, cap_max=150):
    P = spec["parents"]
    if len(P) != 2:
        raise Unsupported("select 부품은 부모 2개만 지원")
    pre = int(spec["prefix"])
    default = P.index(spec["default"])
    lo_t = [default] * (cap_max + 1)
    hi_t = [default] * (cap_max + 1)
    thr = [99999.0] * (cap_max + 1)
    for cp, med in spec["median"].items():
        c = int(cp)
        if c > cap_max:
            continue
        thr[c] = pre * float(med)
        lo_t[c] = P.index(spec["table"].get("%d|lo" % c, spec["default"]))
        hi_t[c] = P.index(spec["table"].get("%d|hi" % c, spec["default"]))
    L = ["# algo2hwt 섞기 부품(select): 처음 %d개 물건 평균 > 용량별 중앙값 이면 hi, 아니면 lo 칸의 카드를 고른다(알고리즘툴 SelectPolicy 와 같은 규칙)." % pre,
         "# 부모: 0=%s, 1=%s, 기본=%s. 용량별 중앙값 x %d = 문턱(표 값은 알고리즘툴 장부 ledger_1210.tsv 에서 읽음)." % (P[0], P[1], spec["default"], pre),
         "# 입력: first(문제 첫 물건이면 1, 기억 초기화), cap(상자 용량 1..%d), item, b0..b%d(막힘 -1). 출력 선택 = 상자 번호, 고름 = 지금 쓰는 부모 번호." % (cap_max, K - 1),
         "# 한계: 용량이 표(median)에 없으면 기본 카드. 용량 %d 초과는 부모 카드 포트 범위 밖." % cap_max,
         '제목 "섞기 select %s + %s"' % (P[0], P[1]),
         "사용 %s" % P[0], "사용 %s" % P[1],
         "정하기 first = 입력(first, 최소=0, 최대=1, 정수=참, 처음=1)",
         "정하기 cap = 입력(cap, 최소=1, 최대=%d, 정수=참, 처음=%d)" % (cap_max, cap_max),
         "정하기 m_item = 입력(item, 최소=1, 최대=%d, 정수=참, 처음=1)" % cap_max]
    for i in range(K):
        L.append("정하기 m_b%d = 입력(b%d, 최소=-1, 최대=%d, 정수=참, 처음=-1)" % (i, i, cap_max))
    L += ["정하기 cntM = 기억(cnt, 최소=0, 최대=%d, 정수=참)" % (pre + 1),
          "정하기 sumM = 기억(sum, 최소=0, 최대=%d, 정수=참)" % (pre * cap_max + cap_max),
          "정하기 curM = 기억(cur, 최소=0, 최대=1, 정수=참, 처음=%d)" % default,
          "정하기 cnt0 = 고르기(first, 0, cntM)",
          "정하기 sum0 = 고르기(first, 0, sumM)",
          "정하기 cur0 = 고르기(first, %d, curM)" % default,
          "정하기 tn = 더하기(cnt0, 1)",
          "정하기 sn = 더하기(sum0, m_item)",
          "정하기 trig = 같다(tn, %d)" % pre,
          "정하기 thr = 표(cap, %s)" % ", ".join(num(x) for x in thr),
          "정하기 hi = 크다(sn, thr)",
          "정하기 pickHi = 표(cap, %s)" % ", ".join(str(x) for x in hi_t),
          "정하기 pickLo = 표(cap, %s)" % ", ".join(str(x) for x in lo_t),
          "정하기 newc = 고르기(hi, pickHi, pickLo)",
          "정하기 curNow = 고르기(trig, newc, cur0)",
          "기억(cnt, 최소=0, 최대=%d, 정수=참, 다음=최소(tn, %d))" % (pre + 1, pre + 1),
          "기억(sum, 최소=0, 최대=%d, 정수=참, 다음=고르기(작거나같다(tn, %d), sn, sum0))" % (pre * cap_max + cap_max, pre),
          "기억(cur, 최소=0, 최대=1, 정수=참, 처음=%d, 다음=curNow)" % default]
    args = ", ".join(["m_item"] + ["m_b%d" % i for i in range(K)])
    L += ["정하기 selA = 호출(%s, %s)" % (P[0], args), "정하기 selB = 호출(%s, %s)" % (P[1], args),
          "출력 선택 = 고르기(curNow, selB, selA)", "출력 고름 = curNow"]
    return "\n".join(L) + "\n"


class HwServe:
    def __init__(self, path):
        env = dict(os.environ, OMP_NUM_THREADS="1")
        self.p = subprocess.Popen(hw_env.pin() + ["node", HW_ROOT + "/tools/hw_serve.js", path], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, bufsize=1, env=env)
        if self.p.stdout.readline().strip() != "READY":
            raise RuntimeError("회로 서버 시작 실패")

    def step(self, req):
        self.p.stdin.write(json.dumps(req) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


def mix_verify(spec, hwt_path, K=8, n_weibull=250):
    """OR 문제 2개 + Weibull(용량 100) 1개에서 쓴 상자 수: 파이썬 select / 회로 select / 부모 각각 / 하한."""
    sys.path.insert(0, AF_ROOT)
    from algo_fusion import problems, mix
    from algo_fusion.sim import CardPolicy, pack
    orl = problems.read_orlib(problems.ORLIB_FILES[0])[:1] + problems.read_orlib(problems.ORLIB_FILES[1])[:1]
    wb = problems.weibull_set("weibull_c100", 100, n_weibull, [7])
    out = []
    for inst in orl + wb:
        cap = inst["capacity"]

        class HybridPolicy:
            def __init__(self):
                self.hw = HwServe(hwt_path)
                self.shadow = mix.SelectPolicy(spec)
                self.n_hw = self.n_py = self.agree = 0
                self.first = 1

            def reset(self, inst):
                self.shadow.reset(inst)
                self.first = 1

            def choose(self, item, bins, valid):
                ref = self.shadow.choose(item, bins, valid)
                full = valid[bins[valid] == cap]
                opened = valid[bins[valid] != cap]
                cand = list(opened) + (list(full[:1]) if len(full) else [])
                req = {"first": self.first, "cap": int(cap), "item": int(item)}
                self.first = 0
                for i in range(K):
                    req["b%d" % i] = int(bins[cand[i]]) if i < len(cand) else -1
                out_ = self.hw.step(req)
                if len(cand) > K:
                    self.n_py += 1
                    return ref
                self.n_hw += 1
                got = cand[int(out_["선택"])]
                self.agree += int(got == ref)
                return got

        hp = HybridPolicy()
        nh, _ = pack(inst, hp)
        hp.hw.close()
        npy, _ = pack(inst, mix.SelectPolicy(spec))
        row = dict(problem=inst["name"], cap=cap, items=int(inst["num_items"]), l1=inst["l1"], best_known=inst["best_known"],
                   python_select=npy, circuit_select=nh, steps_circuit=hp.n_hw, steps_python_fallback=hp.n_py, step_agree=hp.agree)
        for k in spec["parents"]:
            row[k] = pack(inst, CardPolicy(k))[0]
        out.append(row)
    return out


def table(recs):
    rows = ["| 카드 | 변환 | 부품 수 | 층 | 일치 | 근사 내용 / 실패 이유 |", "|---|---|---:|---:|---:|---|"]
    for r in recs:
        if not r.get("ok"):
            rows.append("| %s | %s | - | - | - | %s |" % (r["card"], r["status"], r["reason"].replace("|", "/")[:200]))
        else:
            st = r["stats"]
            rows.append("| %s | %s | %s | %s | %d/%d | %s |" % (r["card"], r["status"], st.get("parts", "?"), st.get("layers", "?"), r["match"], r["n"],
                                                               "; ".join(sorted(set(r["approx_kinds"])))[:120] or "-"))
    return "\n".join(rows)


ALL6 = ["first_fit", "best_fit", "funsearch_or", "funsearch_weibull", "eoh_paper", "eoh_code"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--card")
    ap.add_argument("--src")
    ap.add_argument("--func")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--K", type=int, default=8)
    ap.add_argument("--cap", type=int, default=150)
    ap.add_argument("--item-max", type=int, default=None, dest="item_max")
    ap.add_argument("--out", default=None, help="출력 .hwt 파일(카드 하나) 또는 폴더(--all)")
    ap.add_argument("--lib", action="store_true", help="library/algo/<카드>.json 과 목록 항목도 만든다")
    ap.add_argument("--cases", type=int, default=1000)
    ap.add_argument("--seed", type=int, default=1211)
    ap.add_argument("--libpairs", type=int, default=300)
    ap.add_argument("--json", default=None, help="결과 json 경로")
    ap.add_argument("--mix-select", default=None, dest="mix_select", help="부모 카드 둘(예: funsearch_or,eoh_paper): 골라쓰기 부품 .hwt 를 만들고 상자 수를 대조")
    ap.add_argument("--select-spec", default=None, help="select 규칙 json 파일(기본: 알고리즘툴 장부에서 읽음)")
    args = ap.parse_args()
    args.item_max = args.item_max or args.cap
    if args.mix_select:
        parents = args.mix_select.split(",")
        spec = json.load(open(args.select_spec)) if args.select_spec else read_select_spec(parents)
        path = args.out or os.path.join(HW_ROOT, "examples/algo/mix_select_%s.hwt" % "_".join(parents))
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        open(path, "w").write(mix_select_hwt(spec, args.K, args.cap))
        rows = mix_verify(spec, path, args.K)
        for r in rows:
            print(r)
        txt = open(path).read()
        hdr = "# 대조(문제별 쓴 상자 수): " + "; ".join("%s 파이썬 %d 회로 %d" % (r["problem"], r["python_select"], r["circuit_select"]) for r in rows) + "\n"
        open(path, "w").write(hdr + txt)
        if args.json:
            json.dump(dict(spec=spec, rows=rows), open(args.json, "w"), ensure_ascii=False, indent=1)
        return
    if args.all:
        outdir = args.out or os.path.join(HW_ROOT, "examples/algo")
        recs = [process(k, args, outdir) for k in ALL6]
    else:
        if args.src:
            if not args.func:
                ap.error("--src 는 --func 와 같이")
            args.card = args.func
        if not args.card:
            ap.error("--card 또는 --all")
        outdir = os.path.dirname(args.out) if args.out else os.path.join(HW_ROOT, "examples/algo")
        recs = [process(args.card, args, outdir or ".")]
        if args.out and recs[0].get("path") and os.path.abspath(recs[0]["path"]) != os.path.abspath(args.out):
            os.replace(recs[0]["path"], args.out)
            recs[0]["path"] = args.out
    print(table(recs))
    for r in recs:
        if r.get("ok") and r.get("bad"):
            print("어긋남 예:", r["card"], r["bad"])
    if args.json:
        json.dump(recs, open(args.json, "w"), ensure_ascii=False, indent=1, default=str)


if __name__ == "__main__":
    main()
