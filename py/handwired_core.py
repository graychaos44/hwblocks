"""손배선(Handwired) 핵심 부품 옮김 - 회로 · 빌더 · 칸 · 틱 루프 (2026-10-24, 옮김 1차).

원본: Handwired (Cheng Lou), https://github.com/chenglou/handwired , 커밋 257856e (2026-10-16), 라이선스 MIT.
  Copyright (c) Cheng Lou. 원본 라이선스 전문은 oss_games/_ref/handwired_1024/src/LICENSE.
  이 파일은 원본 TypeScript 를 줄 단위로 번역한 것이 아니라, 원문 위치를 읽고 같은 동작을 파이썬으로 다시 쓴 것이다.
  정본 문서: restructure/HANDWIRED_PORT_1024.md (3장 읽기 결과 · 5장 관리자 판정). 원본은 대조용으로만 둔다(수정 금지).

옮긴 것 (5장 "옮김 1차" 세 묶음만):
  1. 회로(Circuit)와 연산 4종(가중합 affine · 곱+렐루 reglu · 0/1 반올림 boolean · 표 읽기 index), 깊이별 층 나누기 컴파일,
     기준 평가기(FP32, 원본과 같은 순서로 곱해 반올림 -> 더해 반올림), torch 실행기(행렬 방식 / 순차 방식).
  2. 빌더: 비교(격자 정수 비트 / 부호 계단) · 고르기 · 그리고/또는/아님 · 최소/최대(정확판 포함) · 절댓값 · 자르기 ·
     변수 곱 · 표 읽기 · 원핫 고르기 · 후보 중 최댓값 고르기.
  4. 회로 파일 내보내기/읽기 (우리 쪽 추가, 원본에 없음): 컴파일된 층별 회로를 실행기와 분리된 이진 파일(.hwc)로 쓴다.
     형식 표는 맨 아래 "10. 회로 파일" 머리 주석과 restructure/HANDWIRED_PORT_1024.md 6장. 폰 C 실행기 = phone_bench/handwired_1024/hw_run.c.
  3. 칸 선언(constant/input/event/state) + 다음값 짝짓기 + 마침 + 틱 루프(호스트가 입력 쓰기 -> 평가 1회 -> 다음값 되써넣기).
옮기지 않은 것: 스프링/시간 계획, 래치 은행(2차), 같은 합 모으기 최적화(gather lowering), 범위 자동 추론 중 비교 모양을 고르는 데
  쓰이지 않는 부분, 역전파, 회로 합치기(inlineCircuit), 검사기(validateGrids 등), 나눗셈/제곱근 등 lab 의 수치 라이브러리.

원본 이름 1대1 대응표 (원본 -> 여기):
  Circuit -> 회로                       assumeRange -> 범위선언            assumeGrid -> 격자선언
  assumeBit -> 비트선언                 assumeOneHot -> 원핫선언           markRoundingPoint -> 반올림점표시
  circuit.source -> 원천                circuit.constant -> 상수           circuit.affine -> 가중합
  circuit.roundAffine -> 가중합고정     circuit.multiply -> 곱             circuit.select -> 고르기
  circuit.reglu -> 곱렐루               circuit.boolean -> 비트반올림      circuit.indexRead -> 표읽기
  circuit.indexReadAffine -> 표읽기식   circuit.append -> 덧붙이기         circuit.evaluateReference -> 기준평가
  circuit.compileTensorProgram -> 컴파일 (실행: 토치실행기)
  emitRelu -> 렐루                      emitMultiply -> 곱빌더             emitSelect -> 선택
  emitMaximum -> 최대 / emitMinimum -> 최소      emitMaximumExact -> 최대정확 / emitMinimumExact -> 최소정확
  emitClampExact -> 자르기정확          emitAbsolute -> 절댓값             emitClampZeroOne -> 영일자르기
  emitCompare -> 비교                   emitArgmax -> 최댓값고르기         emitFirstActive -> 첫활성고르기
  (toggle.ts 의 all / not 과 expressions.md 의 OR) -> 그리고 / 아님 / 또는
  (Σ selected[i] × values[i], Σ i × selected[i]) -> 원핫고르기 / 원핫번호
  createSourceTable -> 칸표             constant/input/inputBit/event/state/stateBit -> 상수칸/입력칸/입력비트칸/이벤트칸/상태칸/상태비트칸
  oneHot -> 원핫칸묶음                  table.declare/atMostOne/createCircuit/next/finish -> 선언/최대하나/회로만들기/다음/마침
  createEvaluator -> 평가기만들기       (template/toggle.ts 의 machine.step 호스트 쓰기) -> 틱기계

단위/약속: 모든 값은 32비트 실수(FP32). 범위/격자 선언은 증명이 아니라 약속이다(틀리면 조용히 틀린 모양이 지어진다).
  Python float 는 64비트(자바스크립트 number 와 같다), f32() 가 Math.fround 이다.
"""
from __future__ import annotations

import math
import os
import struct
import warnings
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

__all__ = [
    "회로", "회로오류", "f32", "항", "기준평가", "컴파일", "토치실행기", "장치고르기",
    "렐루", "곱빌더", "선택", "최대", "최소", "최대정확", "최소정확", "자르기정확", "절댓값", "영일자르기",
    "비교", "그리고", "아님", "또는", "원핫고르기", "원핫번호", "최댓값고르기", "첫활성고르기",
    "칸표", "상수칸", "입력칸", "입력비트칸", "이벤트칸", "상태칸", "상태비트칸", "원핫칸묶음",
    "평가기만들기", "틱기계", "칸값오류", "회로내보내기", "회로읽기",
]

무한 = math.inf
비어있는범위 = (-math.inf, math.inf)
정확걸음 = 2.0 ** 24                                   # exactGridSteps: FP32 는 정수를 2^24 까지만 정확히 갖는다
가장작은격자 = 2.0 ** -149
가장큰격자 = 2.0 ** 127
인덱스한계 = 2.0 ** 24                                  # indexMagnitudeLimit
묶음그룹임계 = 4                                        # affineShareThreshold: 항 4개 미만 합은 읽는 쪽에 복사해 넣는다
불리언기준 = 8388609.0                                  # boolean 반올림에 쓰는 홀수 (0.5 가 1 로 올림되게)


class 회로오류(ValueError):
    """원본의 invariant 실패에 해당한다."""


def _확인(조건: Any, 메시지: str) -> None:
    if 조건 is not True:                                # 원본: invariant(condition === true)
        raise 회로오류(메시지)


def f32(x: float) -> float:
    """Math.fround - 64비트 값을 가장 가까운 32비트 값으로 (넘치면 무한대)."""
    with np.errstate(all="ignore"):
        return float(np.float32(x))


def _두제곱(지수: int) -> float:
    return math.ldexp(1.0, 지수)


def _최대0(x: float) -> float:
    """Math.max(0, x) - x 가 NaN 이면 NaN (파이썬 max 는 0 을 돌려주므로 따로 쓴다)."""
    if x != x:
        return x
    return x if x > 0 else 0.0


항 = Tuple[int, float]                                  # (wire, 계수)


# ---------------------------------------------------------------------------
# 1. 자료 모양
# ---------------------------------------------------------------------------
@dataclass
class 연산:
    """원본 Operation. 종류 = affine | reglu | boolean | index.
    index 는 문항/문편향 에 '인덱스 식'을 담고 왼쪽은 비운다."""
    종류: str
    왼항: List[항]
    왼편향: float
    문항: List[항]
    문편향: float
    깊이: int
    반올림유지: bool = False
    매크로: Optional[Tuple] = None                      # ('multiply', 왼, 오) | ('select', 문, 끔, 켬)
    읽기: Optional["표읽기정보"] = None
    반올림점: Optional[str] = None                      # boolean | integer bit | sign cascade | marked
    비교비트: bool = False


@dataclass
class 표후보:
    """등록된 후보표 (원본 CandidateTable). 같은 내용의 표는 한 번만 등록된다."""
    번호: int
    후보: Tuple[int, ...]
    최대깊이: int
    범위캐시: Dict[Tuple, Tuple[float, float]] = field(default_factory=dict)


@dataclass
class 표읽기정보:
    표: 표후보
    아래: str                                           # clamp | zero
    위: str
    인덱스범위: Tuple[float, float]


@dataclass
class 원핫묶음:
    구성: List[int]
    모두0허용: bool


# ---------------------------------------------------------------------------
# 2. 항 정리 (normalizeTerms · foldConstantTerms · composeAffineTerms · identityWire)
# ---------------------------------------------------------------------------
def _항정리(항들: Sequence[항]) -> List[항]:
    """wire 번호순으로 정렬하고 같은 wire 의 계수를 더한 뒤 0 계수를 버린다 (원본 normalizeTerms)."""
    정렬 = sorted(((int(w), float(c)) for w, c in 항들), key=lambda t: t[0])   # 파이썬 정렬은 안정 정렬 = 원본과 같다
    합친: List[List[float]] = []
    for w, c in 정렬:
        if 합친 and 합친[-1][0] == w:
            합친[-1][1] += c
        else:
            합친.append([w, c])
    return [(int(w), c) for w, c in 합친 if c != 0]


def _상수접기(항들: Sequence[항], 편향: float, 상수들: Sequence[Optional[float]]) -> Tuple[List[항], float]:
    움직이는: List[항] = []
    for w, c in 항들:
        k = 상수들[w]
        if k is None:
            움직이는.append((w, c))
        else:
            편향 += c * k
    return 움직이는, 편향


def _합치기(항들: Sequence[항], 편향: float, 원천수: int, 연산들: Sequence[연산]) -> Tuple[List[항], float]:
    """항 4개 미만의 일반 가중합은 읽는 쪽 식에 복사해 넣는다 (composeAffineTerms)."""
    새항: List[항] = []
    for w, c in 항들:
        op = None if w < 원천수 else 연산들[w - 원천수]
        if op is None or op.종류 != "affine" or op.반올림유지 or len(op.왼항) >= 묶음그룹임계:
            새항.append((w, c))
            continue
        편향 += c * op.왼편향
        for 의존, 의존계수 in op.왼항:
            새항.append((의존, c * 의존계수))
    return _항정리(새항), 편향


def _같은선(항들: Sequence[항], 편향: float) -> Optional[int]:
    if 편향 != 0 or len(항들) != 1 or 항들[0][1] != 1:
        return None
    return 항들[0][0]


def _항값(values: np.ndarray, 항들: Sequence[항], 편향: float) -> np.ndarray:
    """evaluateTerms: 편향에서 시작해 항을 저장된 순서대로 하나씩 '곱해 반올림, 더해 반올림'. values 는 (폭, 배치) float32."""
    n = values.shape[1]
    v = np.full(n, np.float32(f32(편향)), dtype=np.float32)
    for w, c in 항들:
        v = v + np.float32(c) * values[w]
    return v


def _불리언(v: np.ndarray) -> np.ndarray:
    """evaluateBoolean: f(f(f(점수)+8388609)-8388609). 0.5 는 1 로 반올림된다."""
    기준 = np.float32(불리언기준)
    return (v + 기준) - 기준


def _인덱스위치(인덱스: float, 개수: int, 아래영: bool, 위영: bool) -> int:
    """resolveIndexPosition (낱개 값). 표 안 0..개수-1, 밖이면 가까운 끝, 영이면 -1, NaN 이면 -2."""
    if 인덱스 != 인덱스:
        return -2
    위치 = math.floor(인덱스) if math.isfinite(인덱스) else (-(10 ** 30) if 인덱스 < 0 else 10 ** 30)
    if 위치 < 0:
        return -1 if 아래영 else 0
    if 위치 > 개수 - 1:
        return -1 if 위영 else 개수 - 1
    return 위치


def _표읽기값(values: np.ndarray, 읽기: 표읽기정보, 인덱스: np.ndarray) -> np.ndarray:
    """readIndexedValue 의 배치 판. 고른 후보 값을 반올림 없이 복사한다. 영 쪽은 +0, NaN 인덱스는 NaN."""
    후보 = np.asarray(읽기.표.후보, dtype=np.int64)
    개수 = len(후보)
    배치 = values.shape[1]
    nan = np.isnan(인덱스)
    안전 = np.where(nan, np.float32(0), 인덱스)
    위치 = np.floor(안전.astype(np.float64))
    아래 = 위치 < 0
    위 = 위치 > 개수 - 1
    고른 = np.clip(위치, 0, 개수 - 1).astype(np.int64)
    결과 = values[후보[고른], np.arange(배치)].copy()
    if 읽기.아래 == "zero":
        결과[아래] = np.float32(0)
    if 읽기.위 == "zero":
        결과[위] = np.float32(0)
    결과[nan] = np.float32("nan")
    return 결과


# ---------------------------------------------------------------------------
# 3. 격자 · 범위 추론 (비교 모양을 고르는 데 필요한 만큼만)
# ---------------------------------------------------------------------------
def _가장낮은2제곱(값: float) -> float:
    """값을 나누는 가장 큰 2의 거듭제곱 (예: 12 -> 4, 0.75 -> 0.25). 0 이 아닌 유한한 값에 쓴다."""
    가수, 지수 = math.frexp(abs(값))
    정수 = int(가수 * (1 << 53))
    끝0 = (정수 & -정수).bit_length() - 1
    return math.ldexp(1.0, 지수 - 53 + 끝0)


def _2제곱격자인가(step: float) -> bool:
    return math.isfinite(step) and 가장작은격자 <= step <= 가장큰격자 and _가장낮은2제곱(step) == step


def _식격자(항들: Sequence[항], 편향: float, 격자들, 범위들) -> Optional[Tuple[float, float]]:
    """inferFormGrid: 합의 격자와 크기 한계. 모든 항이 격자를 갖고 부분합이 2^24 걸음 안이면 반올림이 없다."""
    둥근편향 = f32(편향)
    격자 = 무한 if 둥근편향 == 0 else _가장낮은2제곱(둥근편향)
    크기 = abs(둥근편향)
    for w, c in 항들:
        선격자 = 격자들[w]
        if 선격자 is None:
            return None
        lo, hi = 범위들[w]
        가장큰피연산 = max(abs(lo), abs(hi))
        if not math.isfinite(가장큰피연산):
            return None
        둥근계수 = f32(c)
        if 둥근계수 == 0:
            continue
        격자 = min(격자, 선격자 * _가장낮은2제곱(둥근계수))
        크기 += abs(둥근계수) * 가장큰피연산
    if not (math.isfinite(격자) and 격자 >= 가장작은격자 and 크기 <= 정확걸음 * 격자):
        return None
    return min(격자, 가장큰격자), 크기


def _연산격자(종류: str, 왼항, 왼편향, 문항, 문편향, 격자들, 범위들) -> Optional[float]:
    if 종류 == "boolean":
        return 1.0
    왼 = _식격자(왼항, 왼편향, 격자들, 범위들)
    if 왼 is None:
        return None
    if 종류 == "affine":
        return 왼[0]
    문 = _식격자(문항, 문편향, 격자들, 범위들)
    if 문 is None:
        return None
    격자 = 왼[0] * 문[0]
    if not (격자 >= 가장작은격자 and 왼[1] * 문[1] <= 정확걸음 * 격자):
        return None
    return min(격자, 가장큰격자)


def _식범위(항들: Sequence[항], 편향: float, 범위들) -> Tuple[float, float]:
    """evaluateAffineRange: 선언된 범위로 합이 가질 수 있는 범위 (각 단계 FP32 반올림)."""
    최소 = f32(편향)
    최대 = 최소
    for w, c in 항들:
        lo, hi = 범위들[w]
        둥근 = f32(c)
        if 둥근 > 0:
            최소 = f32(최소 + f32(둥근 * lo))
            최대 = f32(최대 + f32(둥근 * hi))
        else:
            최소 = f32(최소 + f32(둥근 * hi))
            최대 = f32(최대 + f32(둥근 * lo))
        if 최소 != 최소 or 최대 != 최대:
            return 비어있는범위
    if 최소 != 최소 or 최대 != 최대:
        return 비어있는범위
    return 최소, 최대


def _렐루곱범위(왼: Tuple[float, float], 문: Tuple[float, float]) -> Tuple[float, float]:
    문최소 = _최대0(문[0])
    문최대 = _최대0(문[1])
    곱들 = [f32(왼[0] * 문최소), f32(왼[0] * 문최대), f32(왼[1] * 문최소), f32(왼[1] * 문최대)]
    if any(p != p for p in 곱들):
        return 비어있는범위
    return min(곱들), max(곱들)


def _직렬키(종류, 왼항, 왼편향, 문항, 문편향) -> Tuple:
    return (종류, 왼편향, tuple(왼항), 문편향, tuple(문항))


# ---------------------------------------------------------------------------
# 4. 회로
# ---------------------------------------------------------------------------
class 회로:
    """연산 목록을 쌓아 가는 회로 (원본 Circuit). wire = 값 하나의 위치 번호: 원천 칸이 앞, 그 뒤가 연산 결과."""

    def __init__(self, 원천수: int):
        self.원천수 = int(원천수)
        self.연산들: List[연산] = []
        self.깊이들: List[int] = [0] * self.원천수
        self.상수들: List[Optional[float]] = [None] * self.원천수
        self.식사전: Dict[Tuple, int] = {}
        self.범위들: List[Tuple[float, float]] = [비어있는범위] * self.원천수
        self.격자들: List[Optional[float]] = [None] * self.원천수
        self.정확비트: List[bool] = [False] * self.원천수
        self.읽힘: List[bool] = [False] * self.원천수
        self.원핫묶음들: List[원핫묶음] = []
        self._표내용: Dict[Tuple[int, ...], 표후보] = {}

    # --- 크기 ---
    @property
    def 폭(self) -> int:
        return self.원천수 + len(self.연산들)

    def _선확인(self, wire: int, 한계: Optional[int] = None) -> None:
        한계 = self.폭 if 한계 is None else 한계
        _확인(isinstance(wire, (int, np.integer)) and 0 <= wire < 한계, "wire is outside the compiled circuit")

    # --- 선언 (증명이 아니라 약속) ---
    def 범위선언(self, wire: int, 최소: float, 최대: float, 기존읽기허용: bool = False) -> None:
        self._선확인(wire)
        _확인(최소 <= 최대, "numeric range is inverted")
        현재 = self.범위들[wire]
        좁힘 = (max(현재[0], 최소), min(현재[1], 최대))
        _확인(좁힘[0] <= 좁힘[1], "numeric range contradicts known bounds")
        좁아짐 = 좁힘[0] > 현재[0] or 좁힘[1] < 현재[1]
        if 좁아짐 and self.읽힘[wire] and not 기존읽기허용:
            _확인(False, f"operations that already read wire {wire} were built with its range {현재[0]}..{현재[1]}, "
                         f"and declaring {최소}..{최대} now doesn't change them. Declare the range before the first "
                         "operation that reads the wire, or pass 기존읽기허용=True")
        self.범위들[wire] = 좁힘

    def 원핫선언(self, 구성: Sequence[int], 모두0허용: bool = False, 기존읽기허용: bool = False) -> None:
        _확인(len(구성) > 0, "a one-hot group needs at least one member")
        본 = set()
        for m in 구성:
            self._선확인(m)
            _확인(m not in 본, "one-hot group members must be distinct wires")
            본.add(m)
            self.범위선언(m, 0, 1, 기존읽기허용)
        self.원핫묶음들.append(원핫묶음(list(구성), 모두0허용))

    def 격자선언(self, wire: int, 걸음: float, 기존읽기허용: bool = False) -> None:
        self._선확인(wire)
        _확인(_2제곱격자인가(걸음), f"a grid step must be a power of two from 2^-149 to 2^127, got {걸음}")
        현재 = self.격자들[wire]
        격자 = max(걸음 if 현재 is None else 현재, 걸음)
        if 격자 != 현재 and self.읽힘[wire] and not 기존읽기허용:
            _확인(False, f"operations that already read wire {wire} were built "
                         f"{'without a grid' if 현재 is None else f'with its grid {현재}'}, and declaring the grid {걸음} "
                         "now doesn't change them. Declare the grid before the first operation that reads the wire")
        self.격자들[wire] = 격자

    def 비트선언(self, wire: int, 기존읽기허용: bool = False) -> None:
        self.범위선언(wire, 0, 1, 기존읽기허용)
        self.정확비트[wire] = True

    def 반올림점표시(self, wire: int) -> None:
        self._반올림점기록(wire, "marked")

    def _반올림점기록(self, wire: int, 종류: str) -> None:
        self._선확인(wire)
        _확인(wire >= self.원천수, "a rounding point must be an operation, not a source cell")
        op = self.연산들[wire - self.원천수]
        if op.반올림점 is None:                         # 먼저 적힌 것이 이긴다 (예: boolean)
            op.반올림점 = 종류

    def 반올림점들(self) -> List[Tuple[int, str]]:
        return [(self.원천수 + i, op.반올림점) for i, op in enumerate(self.연산들) if op.반올림점 is not None]

    def 음수아님(self, wire: int) -> bool:
        return self.범위들[wire][0] >= 0

    def 유한범위(self, wire: int) -> bool:
        lo, hi = self.범위들[wire]
        return math.isfinite(f32(lo)) and math.isfinite(f32(hi))

    # --- 만들기 ---
    def 원천(self, 번호: int) -> int:
        _확인(isinstance(번호, (int, np.integer)) and 0 <= 번호 < self.원천수, f"source cell {번호} is outside the source table")
        return int(번호)

    def 상수(self, 값: float) -> int:
        return self.가중합([], 값)

    def 가중합(self, 항들: Sequence[항], 편향: float = 0.0) -> int:
        return self.덧붙이기("affine", 항들, 편향, [], 0.0)

    def 가중합고정(self, 항들: Sequence[항], 편향: float = 0.0) -> int:
        """항 순서와 입력 wire 를 그대로 지킨다 (상수도 접지 않는다) - 원본 roundAffine."""
        return self.덧붙이기("affine", 항들, 편향, [], 0.0, 반올림유지=True)

    def 곱(self, 왼: int, 오: int) -> int:
        """변수 x 변수. 오른쪽이 0 이상이면 reglu 1개, 부호가 있으면 3개 (a*relu(b) - a*relu(-b))."""
        매크로 = ("multiply", 왼, 오)
        if self.음수아님(오):
            return self.덧붙이기("reglu", [(왼, 1.0)], 0.0, [(오, 1.0)], 0.0, 반올림유지=True, 매크로=매크로)
        if self.음수아님(왼):
            return self.덧붙이기("reglu", [(오, 1.0)], 0.0, [(왼, 1.0)], 0.0, 반올림유지=True, 매크로=매크로)
        양 = self.덧붙이기("reglu", [(왼, 1.0)], 0.0, [(오, 1.0)], 0.0, 반올림유지=True)
        음 = self.덧붙이기("reglu", [(왼, 1.0)], 0.0, [(오, -1.0)], 0.0, 반올림유지=True)
        return self.덧붙이기("affine", [(양, 1.0), (음, -1.0)], 0.0, [], 0.0, 반올림유지=True, 매크로=매크로)

    def 고르기(self, 문: int, 끔: int, 켬: int) -> int:
        """조건 ? 켬 : 끔 = 문*켬 + (1-문)*끔. 양쪽 다 계산한다. 문이 정확히 0/1 일 때 정확하다."""
        보수 = self.가중합고정([(문, -1.0)], 1.0)
        고른켬 = self.곱(문, 켬)
        고른끔 = self.곱(보수, 끔)
        return self.덧붙이기("affine", [(고른켬, 1.0), (고른끔, 1.0)], 0.0, [], 0.0,
                          반올림유지=True, 매크로=("select", 문, 끔, 켬))

    def 곱렐루(self, 왼항: Sequence[항], 왼편향: float, 문항: Sequence[항], 문편향: float) -> int:
        return self.덧붙이기("reglu", 왼항, 왼편향, 문항, 문편향)

    def 비트반올림(self, wire: int) -> int:
        lo, hi = self.범위들[wire]
        _확인(lo >= 0 and hi <= 1, "boolean input must be within zero and one")
        return self.덧붙이기("boolean", [(wire, 1.0)], 0.0, [], 0.0)

    def 표읽기(self, 인덱스: int, 후보: Sequence[int], 범위밖: str = "clamp") -> int:
        """후보[floor(인덱스)] 를 반올림 없이 복사한다. 인덱스는 정수여야 하고 선언 범위가 ±2^24 안쪽이어야 한다."""
        self._선확인(인덱스)
        return self.표읽기식([(인덱스, 1.0)], 0.0, 후보, 범위밖, 범위밖, 인덱스범위=self.범위들[인덱스])

    def 표읽기식(self, 인덱스항: Sequence[항], 인덱스편향: float, 후보: Sequence[int],
              아래: str, 위: str, 인덱스범위: Optional[Tuple[float, float]] = None) -> int:
        폭 = self.폭
        _확인(아래 in ("clamp", "zero") and 위 in ("clamp", "zero"), "index read sides must be clamp or zero")
        for w, c in 인덱스항:
            self._선확인(w, 폭)
            _확인(math.isfinite(c), "index coefficient must be finite")
        _확인(math.isfinite(인덱스편향), "index bias must be finite")
        표 = self._표등록(후보)
        항들, 편향 = _상수접기(_항정리(인덱스항), 인덱스편향, self.상수들)
        읽은항 = 항들
        항들, 편향 = _합치기(항들, 편향, self.원천수, self.연산들)
        if len(항들) == 0:
            상수인덱스 = f32(편향)
            _확인(상수인덱스 == 상수인덱스, "a constant index must not be NaN")
            위치 = _인덱스위치(상수인덱스, len(표.후보), 아래 == "zero", 위 == "zero")
            return 표.후보[위치] if 위치 >= 0 else self.가중합([], 0.0)
        범위 = _식범위(항들, 편향, self.범위들)
        if 인덱스범위 is not None:
            범위 = (max(범위[0], 인덱스범위[0]), min(범위[1], 인덱스범위[1]))
            _확인(not (범위[0] > 범위[1]), "the declared index range contradicts the range inferred from the index form")
        _확인(범위[0] > -인덱스한계 and 범위[1] < 인덱스한계,
            f"index read needs an index range declared strictly inside +-2^24, got {범위[0]}..{범위[1]}")
        키 = (_직렬키("index", [], 0.0, 항들, 편향), 아래, 위, 표.번호)
        있는 = self.식사전.get(키)
        if 있는 is not None:
            return 있는
        깊이 = 표.최대깊이
        for 의존, _ in 항들:
            깊이 = max(깊이, self.깊이들[의존])
        self.연산들.append(연산("index", [], 0.0, 항들, 편향, 깊이 + 1, 읽기=표읽기정보(표, 아래, 위, 범위)))
        self.깊이들.append(깊이 + 1)
        self.상수들.append(None)
        self.격자들.append(None)
        self.정확비트.append(False)
        self.읽힘.append(False)
        for w, _ in 읽은항:
            self.읽힘[w] = True
        self.범위들.append(_표읽기범위(표, 범위, 아래, 위, self.범위들))
        새wire = 폭
        self.식사전[키] = 새wire
        return 새wire

    def _표등록(self, 후보: Sequence[int]) -> 표후보:
        _확인(len(후보) > 0, "an index read needs at least one candidate")
        폭 = self.폭
        최대깊이 = 0
        for c in 후보:
            self._선확인(c, 폭)
            최대깊이 = max(최대깊이, self.깊이들[c])
        키 = tuple(int(c) for c in 후보)
        표 = self._표내용.get(키)
        if 표 is None:
            표 = 표후보(len(self._표내용), 키, 최대깊이)
            self._표내용[키] = 표
            for c in 키:
                self.읽힘[c] = True
        return 표

    def 덧붙이기(self, 종류: str, 왼항: Sequence[항], 왼편향: float, 문항: Sequence[항], 문편향: float,
              반올림유지: bool = False, 매크로: Optional[Tuple] = None) -> int:
        """연산 하나를 쌓는다 (원본 append). 같은 식이면 있던 wire 를 돌려주고, 작은 합은 읽는 쪽에 복사해 넣는다."""
        왼항 = list(왼항)
        문항 = list(문항)
        왼편향 = float(왼편향)
        문편향 = float(문편향)
        읽은왼, 읽은문 = 왼항, 문항
        if not 반올림유지:
            왼항, 왼편향 = _상수접기(_항정리(왼항), 왼편향, self.상수들)
            문항, 문편향 = _상수접기(_항정리(문항), 문편향, self.상수들)
            읽은왼, 읽은문 = 왼항, 문항
            첫별칭 = _같은선(왼항, 왼편향) if 종류 == "affine" else None
            if 첫별칭 is not None:
                return 첫별칭
            왼항, 왼편향 = _합치기(왼항, 왼편향, self.원천수, self.연산들)
            문항, 문편향 = _합치기(문항, 문편향, self.원천수, self.연산들)
            if 종류 == "reglu" and len(문항) == 0:
                문 = _최대0(문편향)
                종류 = "affine"
                왼항 = [] if 문 == 0 else [(w, c * 문) for w, c in 왼항]
                왼편향 *= 문
                문편향 = 0.0
            elif 종류 == "reglu" and len(왼항) == 0 and 왼편향 == 0:
                종류 = "affine"
                문항 = []
                문편향 = 0.0
            합쳐진별칭 = _같은선(왼항, 왼편향) if 종류 == "affine" else None
            if 합쳐진별칭 is not None:
                return 합쳐진별칭
        키 = (_직렬키(종류, 왼항, 왼편향, 문항, 문편향), 반올림유지, 매크로)
        있는 = self.식사전.get(키)
        if 있는 is not None:
            return 있는
        wire = self.폭
        의존들 = (list(왼항) + list(문항)) if 종류 == "reglu" else list(왼항)
        깊이 = 0
        for 의존, _ in 의존들:
            깊이 = max(깊이, self.깊이들[의존])
        self.연산들.append(연산(종류, 왼항, 왼편향, 문항, 문편향, 깊이 + 1, 반올림유지=반올림유지, 매크로=매크로,
                            반올림점="boolean" if 종류 == "boolean" else None))
        self.깊이들.append(깊이 + 1)
        self.상수들.append(왼편향 if (not 반올림유지 and 종류 == "affine" and len(왼항) == 0) else None)
        self.격자들.append(_연산격자(종류, 왼항, 왼편향, 문항, 문편향, self.격자들, self.범위들))
        self.정확비트.append(False)
        self.읽힘.append(False)
        if len(왼항) > 0:
            for 의존, _ in 읽은왼:
                self.읽힘[의존] = True
        if len(문항) > 0:
            for 의존, _ in 읽은문:
                self.읽힘[의존] = True
        왼범위 = _식범위(왼항, 왼편향, self.범위들)
        if 종류 == "affine":
            새범위 = 왼범위
        elif 종류 == "reglu":
            새범위 = _렐루곱범위(왼범위, _식범위(문항, 문편향, self.범위들))
        else:
            새범위 = (0.0, 1.0)
        self.범위들.append(새범위)
        self.식사전[키] = wire
        return wire

    # --- 평가 ---
    def 기준평가(self, 원천: Any) -> np.ndarray:
        return 기준평가(self, 원천)

    def 컴파일(self, 뿌리들: Optional[Sequence[int]] = None) -> "프로그램":
        return 컴파일(self, 뿌리들)


def _표읽기범위(표: 표후보, 인덱스범위, 아래, 위, 범위들) -> Tuple[float, float]:
    """indexReadRange: 인덱스가 닿을 수 있는 후보들의 범위 합집합 (영 쪽이 닿으면 0 도 포함)."""
    후보 = 표.후보
    개수 = len(후보)
    최저 = max(-1, min(개수, _바닥(인덱스범위[0])))
    최고 = max(-1, min(개수, _바닥(인덱스범위[1])))
    키 = (최저, 최고, 아래, 위)
    범위 = 표.범위캐시.get(키)
    if 범위 is None:
        최소, 최대 = math.inf, -math.inf
        마지막직접 = min(최고, 개수 - 1)
        for 위치 in range(max(최저, 0), 마지막직접 + 1):
            lo, hi = 범위들[후보[위치]]
            최소, 최대 = min(최소, lo), max(최대, hi)
        if 최저 < 0:
            lo, hi = (0.0, 0.0) if 아래 == "zero" else 범위들[후보[0]]
            최소, 최대 = min(최소, lo), max(최대, hi)
        if 최고 > 개수 - 1:
            lo, hi = (0.0, 0.0) if 위 == "zero" else 범위들[후보[개수 - 1]]
            최소, 최대 = min(최소, lo), max(최대, hi)
        범위 = (최소, 최대)
        표.범위캐시[키] = 범위
    return 범위


def _바닥(x: float) -> int:
    if x != x:
        return 0
    if math.isinf(x):
        return -(10 ** 9) if x < 0 else 10 ** 9
    return math.floor(x)


# ---------------------------------------------------------------------------
# 5. 기준 평가기 (원본 evaluateReference: 연산을 순서대로 하나씩, FP32)
# ---------------------------------------------------------------------------
def 기준평가(c: 회로, 원천: Any, 범위검사: bool = True) -> np.ndarray:
    """원천 (원천수,) 또는 (원천수, 배치) -> 모든 wire 의 값 (폭,) 또는 (폭, 배치) float32.
    항마다 '곱해 반올림 -> 더해 반올림' 을 원본과 같은 순서로 한다 (numpy float32 는 자바스크립트의 fround(a*b),
    fround(a+b) 와 비트까지 같다: 64비트 중간값이 32비트 두 배 이상이라 이중 반올림이 생기지 않는다)."""
    원 = np.asarray(원천, dtype=np.float32)
    한개 = 원.ndim == 1
    if 한개:
        원 = 원[:, None]
    _확인(원.shape[0] == c.원천수, "source table has the wrong length")
    if 범위검사:
        원천범위검사(c, 원)
    n = 원.shape[1]
    values = np.empty((c.폭, n), dtype=np.float32)
    values[: c.원천수] = 원
    제로 = np.float32(0)
    with np.errstate(all="ignore"):
        for i, op in enumerate(c.연산들):
            v = _항값(values, op.왼항, op.왼편향)
            if op.종류 == "reglu":
                문 = _항값(values, op.문항, op.문편향)
                v = v * np.maximum(제로, 문)
            elif op.종류 == "boolean":
                v = _불리언(v)
            elif op.종류 == "index":
                v = _표읽기값(values, op.읽기, _항값(values, op.문항, op.문편향))
            values[c.원천수 + i] = v
    return values[:, 0] if 한개 else values


def 원천범위검사(c: 회로, 원천: np.ndarray) -> None:
    """validateSourceRanges: 원천 칸이 선언된 범위 안인가 (한 칸이라도 벗어나면 예외)."""
    원 = np.asarray(원천)
    for w in range(c.원천수):
        lo, hi = c.범위들[w]
        x = 원[w]
        if not np.all((x >= lo) & (x <= hi)):
            raise 회로오류(f"source wire {w} is outside its assumed range")


# ---------------------------------------------------------------------------
# 6. 컴파일 (깊이별 층 나누기) 와 torch 실행기
# ---------------------------------------------------------------------------
@dataclass
class 층:
    입력위치: np.ndarray                                # 이 층이 읽는 값들의 묶음 위치(packed 번호), 오름차순
    출력수: int
    편향: np.ndarray                                    # 행마다 (출력 행 + 문 행 + 인덱스 행)
    문행: List[int]                                     # reglu 인 출력 행 번호
    비트행: List[int]                                   # boolean 인 출력 행 번호
    행오프셋: np.ndarray
    열: np.ndarray
    가중치: np.ndarray
    읽기들: List[Tuple[int, int, bool, bool, np.ndarray]]   # (출력행, 인덱스행, 아래영, 위영, 후보 묶음 위치)


@dataclass
class 프로그램:
    층들: List[층]
    뿌리: np.ndarray
    원천수: int
    값수: int
    wire순서: np.ndarray                                # 묶음 위치 -> wire 번호
    폭: int

    @property
    def 연산수(self) -> int:
        return self.값수 - self.원천수

    def 묶음위치(self, wire: int) -> int:
        return int(np.where(self.wire순서 == wire)[0][0])


def _살아있는연산(c: 회로, 뿌리들: Sequence[int]) -> np.ndarray:
    """요청한 뿌리에 닿는 연산만 (findLiveOperations). 후보표는 한 번만 훑는다."""
    살아 = np.zeros(len(c.연산들), dtype=bool)
    대기 = list(뿌리들)
    본표 = set()
    while 대기:
        wire = 대기.pop()
        c._선확인(wire)
        if wire < c.원천수:
            continue
        i = wire - c.원천수
        if 살아[i]:
            continue
        살아[i] = True
        op = c.연산들[i]
        대기.extend(w for w, _ in op.왼항)
        대기.extend(w for w, _ in op.문항)
        if op.읽기 is not None and op.읽기.표.번호 not in 본표:
            본표.add(op.읽기.표.번호)
            대기.extend(op.읽기.표.후보)
    return 살아


def 컴파일(c: 회로, 뿌리들: Optional[Sequence[int]] = None) -> 프로그램:
    """살아있는 연산을 깊이별 층으로 나눈다 (compileTensorProgram, 합 모으기 gather 최적화는 뺐다).
    같은 깊이 = 같은 층. 층 하나 = 희소 행렬곱 + 문(렐루 곱) + 비트 반올림 + 표 읽기."""
    폭 = c.폭
    뿌리 = list(range(c.원천수, 폭)) if 뿌리들 is None else [int(w) for w in 뿌리들]
    살아 = _살아있는연산(c, 뿌리)
    층별: Dict[int, List[int]] = {}
    for i, op in enumerate(c.연산들):
        if 살아[i]:
            층별.setdefault(op.깊이 - 1, []).append(i)
    값수 = c.원천수 + int(살아.sum())
    wire순서 = np.zeros(값수, dtype=np.int64)
    묶음위치 = np.full(폭, -1, dtype=np.int64)
    for w in range(c.원천수):
        wire순서[w] = w
        묶음위치[w] = w
    쓸수있는 = c.원천수
    층들: List[층] = []
    표위치: Dict[int, np.ndarray] = {}
    for 층번호 in sorted(층별):
        연산번호들 = 층별[층번호]
        출력수 = len(연산번호들)
        입력집합 = set()
        for i in 연산번호들:
            op = c.연산들[i]
            입력집합.update(w for w, _ in op.왼항)
            입력집합.update(w for w, _ in op.문항)
        입력순 = sorted(입력집합, key=lambda w: 묶음위치[w])
        열번호 = {w: k for k, w in enumerate(입력순)}
        문수 = sum(1 for i in 연산번호들 if c.연산들[i].종류 == "reglu")
        읽기수 = sum(1 for i in 연산번호들 if c.연산들[i].종류 == "index")
        행수 = 출력수 + 문수 + 읽기수
        편향 = np.zeros(행수, dtype=np.float32)
        문행: List[int] = []
        비트행: List[int] = []
        행항: List[List[항]] = [[] for _ in range(행수)]
        읽기들: List[Tuple[int, int, bool, bool, np.ndarray]] = []
        문칸 = 0
        읽기칸 = 0
        for 행, i in enumerate(연산번호들):
            op = c.연산들[i]
            wire = c.원천수 + i
            wire순서[쓸수있는 + 행] = wire
            묶음위치[wire] = 쓸수있는 + 행
            편향[행] = np.float32(f32(op.왼편향))
            행항[행] = op.왼항
            if op.종류 == "reglu":
                문행번호 = 출력수 + 문칸
                편향[문행번호] = np.float32(f32(op.문편향))
                문행.append(행)
                행항[문행번호] = op.문항
                문칸 += 1
            elif op.종류 == "boolean":
                비트행.append(행)
            elif op.종류 == "index":
                읽기행 = 출력수 + 문수 + 읽기칸
                편향[읽기행] = np.float32(f32(op.문편향))
                행항[읽기행] = op.문항
                표 = op.읽기.표
                if 표.번호 not in 표위치:
                    표위치[표.번호] = np.array([묶음위치[w] for w in 표.후보], dtype=np.int64)
                    _확인(bool(np.all(표위치[표.번호] >= 0)) and bool(np.all(표위치[표.번호] < 쓸수있는)),
                        "index read candidate is not available")
                읽기들.append((행, 읽기행, op.읽기.아래 == "zero", op.읽기.위 == "zero", 표위치[표.번호]))
                읽기칸 += 1
        행오프셋 = np.zeros(행수 + 1, dtype=np.int64)
        for r in range(행수):
            행오프셋[r + 1] = 행오프셋[r] + len(행항[r])
        열 = np.zeros(int(행오프셋[-1]), dtype=np.int64)
        가중치 = np.zeros(int(행오프셋[-1]), dtype=np.float32)
        k = 0
        for r in range(행수):
            for w, coef in 행항[r]:
                열[k] = 열번호[w]
                가중치[k] = np.float32(coef)
                k += 1
        층들.append(층(np.array([묶음위치[w] for w in 입력순], dtype=np.int64), 출력수, 편향, 문행, 비트행,
                     행오프셋, 열, 가중치, 읽기들))
        쓸수있는 += 출력수
    return 프로그램(층들, np.asarray(뿌리, dtype=np.int64), c.원천수, 값수, wire순서, 폭)


def 장치고르기(장치: str = "cpu") -> str:
    """토치 장치 이름을 정한다. 'auto' = cuda -> mps(맥 메탈) -> cpu 순. 기본은 cpu 그대로."""
    import torch
    if 장치 == "auto":
        if torch.cuda.is_available():
            return "cuda"
        mps = getattr(torch.backends, "mps", None)
        return "mps" if mps is not None and mps.is_available() else "cpu"
    _확인(isinstance(장치, str) and 장치.split(":")[0] in ("cpu", "cuda", "mps"), "장치는 cpu|cuda|mps|auto")
    return 장치


class 토치실행기:
    """컴파일된 프로그램을 torch 로 돌린다 (빠른 판). 입력은 (원천수,) 또는 (원천수, 배치) 의 넘파이/토치 배열.

    방식:
      '행렬' - 층마다 (희소 또는 밀집) 행렬곱 + 편향. 빠르다. 연속값은 합 순서가 달라져 1e-6 안팎 어긋날 수 있고,
               정수 비트로 지은 판단은 비트까지 같다. 희소(기본)는 구조상 없는 항을 건너뛰어 0 x 무한대 = NaN 이 번지지 않는다.
               밀집(밀집=True)은 입력에 무한대가 섞이면 같은 층 다른 행까지 NaN 이 번진다 - 유한한 입력에서만 쓴다.
      '순차' - 항 자리마다 '곱해 반올림 -> 더해 반올림' 을 편향에서 시작해 원본 순서로 한다. 기준 평가기와 비트까지 같다.
    run(입력) -> 뿌리 값들 (뿌리수, 배치) float32 넘파이. 모든 wire 값이 필요하면 전체값(입력).
    """

    def __init__(self, 프로그램_: 프로그램, 방식: str = "행렬", 밀집: bool = False, 장치: str = "cpu"):
        import torch
        _확인(방식 in ("행렬", "순차"), "방식은 행렬 또는 순차")
        self.t = torch
        self.프로그램 = 프로그램_
        self.방식 = 방식
        self.밀집 = 밀집
        self.장치 = 장치 = 장치고르기(장치)
        # 맥 메탈(mps)은 64비트 소수가 없다. 바닥값은 32비트 그대로 정확하므로 결과는 같다.
        self._바닥형 = torch.float32 if self.장치.startswith("mps") else torch.float64
        t = torch
        pos = {int(w): i for i, w in enumerate(프로그램_.wire순서)}
        self._뿌리위치 = np.array([pos[int(w)] for w in 프로그램_.뿌리], dtype=np.int64)
        self._층 = []
        for L in 프로그램_.층들:
            행수 = len(L.편향)
            항: Dict[str, Any] = {
                "입력위치": t.as_tensor(L.입력위치, dtype=t.long, device=장치),
                "편향": t.as_tensor(L.편향, dtype=t.float32, device=장치),
                "문행": t.as_tensor(L.문행, dtype=t.long, device=장치),
                "비트행": t.as_tensor(L.비트행, dtype=t.long, device=장치),
            }
            if 방식 == "행렬":
                if 밀집 or 장치.startswith("mps"):              # 맥 메탈은 희소 CSR 이 없어 밀집으로 (유한 입력에서만)
                    W = np.zeros((행수, len(L.입력위치)), dtype=np.float32)
                    for r in range(행수):
                        for k in range(int(L.행오프셋[r]), int(L.행오프셋[r + 1])):
                            W[r, int(L.열[k])] += L.가중치[k]
                    항["W"] = t.as_tensor(W, device=장치)
                elif len(L.입력위치) > 0 and len(L.열) > 0:
                    with warnings.catch_warnings():             # 희소 CSR 은 베타라는 경고가 매번 뜬다
                        warnings.simplefilter("ignore")
                        csr = t.sparse_csr_tensor(t.as_tensor(L.행오프셋, dtype=t.int64), t.as_tensor(L.열, dtype=t.int64),
                                                  t.as_tensor(L.가중치), size=(행수, len(L.입력위치)), dtype=t.float32)
                    항["W"] = csr.to(장치)
                else:
                    항["W"] = None
            else:
                최대항 = int(np.max(np.diff(L.행오프셋))) if 행수 > 0 else 0
                열표 = np.zeros((최대항, 행수), dtype=np.int64)
                가중표 = np.zeros((최대항, 행수), dtype=np.float32)
                있음표 = np.zeros((최대항, 행수), dtype=bool)
                for r in range(행수):
                    for j, k in enumerate(range(int(L.행오프셋[r]), int(L.행오프셋[r + 1]))):
                        열표[j, r] = L.열[k]
                        가중표[j, r] = L.가중치[k]
                        있음표[j, r] = True
                항["열표"] = t.as_tensor(열표, device=장치)
                항["가중표"] = t.as_tensor(가중표, device=장치)
                항["있음표"] = t.as_tensor(있음표, device=장치)
            항["읽기"] = [(r, ir, az, uz, t.as_tensor(cp, dtype=t.long, device=장치)) for r, ir, az, uz, cp in L.읽기들]
            self._층.append(항)

    def 전체값(self, 입력: Any) -> np.ndarray:
        """묶음 값 (값수, 배치) float32 - 묶음 위치 순서. wire 번호로 보려면 프로그램.wire순서."""
        t = self.t
        P0 = 입력.detach().cpu().numpy() if hasattr(입력, "detach") else np.asarray(입력, dtype=np.float32)
        한개 = P0.ndim == 1
        if 한개:
            P0 = P0[:, None]
        _확인(P0.shape[0] == self.프로그램.원천수, "source table has the wrong length")
        n = P0.shape[1]
        P = t.zeros((self.프로그램.값수, n), dtype=t.float32, device=self.장치)
        P[: self.프로그램.원천수] = t.as_tensor(np.ascontiguousarray(P0, dtype=np.float32), device=self.장치)
        쓸수있는 = self.프로그램.원천수
        기준 = t.tensor(불리언기준, dtype=t.float32, device=self.장치)
        영 = t.zeros((), dtype=t.float32, device=self.장치)
        with t.no_grad():
            for L, 정보 in zip(self.프로그램.층들, self._층):
                출력수 = L.출력수
                inp = P[정보["입력위치"]] if len(L.입력위치) else t.zeros((0, n), dtype=t.float32, device=self.장치)
                행수 = len(L.편향)
                if self.방식 == "행렬":
                    if 정보["W"] is None or len(L.입력위치) == 0:
                        proj = 정보["편향"][:, None].expand(행수, n).clone()
                    elif self.밀집:
                        proj = 정보["W"] @ inp + 정보["편향"][:, None]
                    else:
                        proj = (정보["W"] @ inp) + 정보["편향"][:, None]
                else:
                    proj = 정보["편향"][:, None].expand(행수, n).clone()
                    for j in range(정보["열표"].shape[0]):
                        곱 = 정보["가중표"][j][:, None] * inp[정보["열표"][j]]
                        proj = t.where(정보["있음표"][j][:, None], proj + 곱, proj)
                for r, ir, az, uz, cp in 정보["읽기"]:
                    proj[r] = self._읽기(P, proj[ir], cp, az, uz)
                if len(L.문행):
                    proj[정보["문행"]] = proj[정보["문행"]] * t.maximum(영, proj[출력수 + t.arange(len(L.문행), device=self.장치)])
                if len(L.비트행):
                    proj[정보["비트행"]] = (proj[정보["비트행"]] + 기준) - 기준
                P[쓸수있는: 쓸수있는 + 출력수] = proj[:출력수]
                쓸수있는 += 출력수
        out = P.detach().cpu().numpy()
        return out[:, 0] if 한개 else out

    def _읽기(self, P, 인덱스, cp, 아래영, 위영):
        t = self.t
        개수 = len(cp)
        n = 인덱스.shape[0]
        nan = t.isnan(인덱스)
        바닥 = t.floor(t.where(nan, t.zeros_like(인덱스), 인덱스)).to(self._바닥형)
        아래 = 바닥 < 0
        위 = 바닥 > 개수 - 1
        고른 = t.clamp(바닥, 0, 개수 - 1).to(t.long)
        값 = P[cp[고른], t.arange(n, device=self.장치)].clone()
        if 아래영:
            값[아래] = 0
        if 위영:
            값[위] = 0
        값[nan] = float("nan")
        return 값

    def run(self, 입력: Any) -> np.ndarray:
        전체 = self.전체값(입력)
        return 전체[self._뿌리위치]

    def wire값(self, 입력: Any) -> np.ndarray:
        """살아있는 모든 wire 의 값을 wire 번호 자리에 놓는다 (안 쓰는 wire 는 0). 기준 평가기와 대조할 때 쓴다."""
        전체 = self.전체값(입력)
        한개 = 전체.ndim == 1
        if 한개:
            전체 = 전체[:, None]
        결과 = np.zeros((self.프로그램.폭, 전체.shape[1]), dtype=np.float32)
        결과[self.프로그램.wire순서] = 전체
        return 결과[:, 0] if 한개 else 결과


# ---------------------------------------------------------------------------
# 7. 빌더 (expressions.md 의 대응표)
# ---------------------------------------------------------------------------
def 렐루(c: 회로, 값: int) -> int:
    return c.곱렐루([], 1.0, [(값, 1.0)], 0.0)


def 곱빌더(c: 회로, a: int, b: int) -> int:
    return c.곱(a, b)


def 선택(c: 회로, 문: int, 끔: int, 켬: int) -> int:
    return c.고르기(문, 끔, 켬)


def 최대(c: 회로, a: int, b: int) -> int:
    """b + relu(a-b). 정수이고 크기 2^23 미만일 때만 정확하다 (소수는 어긋남). 정확판은 최대정확."""
    차 = c.가중합고정([(a, 1.0), (b, -1.0)])
    결과 = c.가중합고정([(b, 1.0), (렐루(c, 차), 1.0)])
    (alo, ahi), (blo, bhi) = c.범위들[a], c.범위들[b]
    if alo >= 0 and ahi <= 1 and blo >= 0 and bhi <= 1:
        c.범위선언(결과, 0, 1)
    return 결과


def 최소(c: 회로, a: int, b: int) -> int:
    """a - relu(a-b). 정수이고 크기 2^23 미만일 때만 정확하다."""
    차 = c.가중합고정([(a, 1.0), (b, -1.0)])
    결과 = c.가중합고정([(a, 1.0), (렐루(c, 차), -1.0)])
    if c.음수아님(a) and c.음수아님(b) and c.유한범위(a) and c.유한범위(b):
        c.범위선언(결과, 0, f32(c.범위들[a][1]))
    return 결과


def 절댓값(c: 회로, 값: int) -> int:
    """relu(x) + relu(-x)  (원본 emitAbsolute, 비공개 함수)."""
    return c.가중합([(렐루(c, 값), 1.0), (렐루(c, c.가중합([(값, -1.0)])), 1.0)])


def 영일자르기(c: 회로, 값: int, 하나: int) -> int:
    """relu(v) - relu(v - 1)  (원본 emitClampZeroOne, 비공개 함수). 하나 = 값이 1 인 wire."""
    양 = 렐루(c, 값)
    일위 = 렐루(c, c.가중합([(값, 1.0), (하나, -1.0)]))
    결과 = c.가중합([(양, 1.0), (일위, -1.0)])
    c.범위선언(결과, 0, 1)
    return 결과


def 그리고(c: 회로, 비트들: Sequence[int]) -> int:
    """JS bits.every(b => b === 1) = relu(합 - (N-1)). 정확한 비트일 때 정확하다."""
    return c.곱렐루([], 1.0, [(b, 1.0) for b in 비트들], 1.0 - len(비트들))


def 아님(c: 회로, 비트: int) -> int:
    return c.가중합([(비트, -1.0)], 1.0)


def 또는(c: 회로, 비트들: Sequence[int], 동시에둘못켜짐: bool = False) -> int:
    """OR = 1 - relu(1 - 합). 동시에 둘 이상 못 켜지면 그냥 합 (expressions.md)."""
    합항 = [(b, 1.0) for b in 비트들]
    if 동시에둘못켜짐:
        return c.가중합(합항)
    return c.가중합([(c.곱렐루([], 1.0, [(b, -1.0) for b in 비트들], 1.0), -1.0)], 1.0)


def 원핫번호(c: 회로, 선택열: Sequence[int]) -> int:
    """selected.indexOf(1) = Σ i x selected[i]  (한 개의 합)."""
    return c.가중합([(w, float(i)) for i, w in enumerate(선택열)])


def 원핫고르기(c: 회로, 선택열: Sequence[int], 값열: Sequence[int]) -> int:
    """Σ selected[i] x values[i]  (마스크 합). 선택열이 원핫이면 고른 값이 그대로 나온다."""
    return c.가중합([(c.곱(s, v), 1.0) for s, v in zip(선택열, 값열)])


# --- 비교 (emitCompare) ---
@dataclass
class _피연산:
    wire: Optional[int]
    값: float
    범위: Tuple[float, float]
    격자: Optional[float]


def _비교피연산(c: 회로, w: int) -> _피연산:
    c._선확인(w)
    k = c.상수들[w]
    if k is not None:
        값 = f32(k)
        _확인(math.isfinite(값), "a constant comparison operand must be finite")
        return _상수피연산(값)
    return _피연산(w, 0.0, c.범위들[w], c.격자들[w])


def _상수피연산(값: float) -> _피연산:
    정규 = 0.0 if 값 == 0 else 값                       # -0 과 +0 은 같다
    return _피연산(None, 정규, (정규, 정규), 무한 if 정규 == 0 else _가장낮은2제곱(정규))


def 비교(c: 회로, a: int, 관계: str, b: int, 반올림비트로끝: bool = False) -> int:
    """[a 관계 b] 를 정확한 0/1 비트로. 관계 = > >= < <= ===.
    두 값이 격자 위에 있으면 정수 비트(2개 연산, 2층), 아니면 부호 계단식(>= 가 15개, 14층). 두 값 모두 유한한 범위 선언이 필요하다.
    임계값이 FP32 가 아니면(예 5/24) x >= t 에는 t 이상 가장 작은 FP32 값을 미리 골라 상수로 넣는다."""
    _확인(관계 in (">", ">=", "<", "<=", "==="), f"comparison relation must be >, >=, <, <= or ===, got {관계}")
    왼 = _비교피연산(c, a)
    오 = _비교피연산(c, b)
    if 관계 in ("<", "<="):
        왼, 오 = 오, 왼
    시험 = "greater" if 관계 in (">", "<") else ("equal" if 관계 == "===" else "atLeast")
    if 왼.wire is None and 오.wire is None:
        성립 = (왼.값 > 오.값) if 시험 == "greater" else ((왼.값 >= 오.값) if 시험 == "atLeast" else 왼.값 == 오.값)
        return c.가중합([], 1.0 if 성립 else 0.0)
    for p in (왼, 오):
        lo, hi = p.범위
        if not (math.isfinite(lo) and math.isfinite(hi)):
            _확인(False, f"emitCompare needs finite declared ranges on both operands, got {lo}..{hi}")
    if 왼.wire == 오.wire:
        return c.가중합([], 0.0 if 시험 == "greater" else 1.0)
    차한계 = max(abs(왼.범위[1] - 오.범위[0]), abs(왼.범위[0] - 오.범위[1]))
    _확인(math.isfinite(f32(차한계)), "the difference of the declared operand ranges can overflow FP32")
    항들: List[항] = []
    if 왼.wire is not None:
        항들.append((왼.wire, 1.0))
    if 오.wire is not None:
        항들.append((오.wire, -1.0))
    편향 = 왼.값 - 오.값
    비트 = _격자비교(c, 왼, 오, 항들, 편향, 시험, 반올림비트로끝)
    if 비트 is None:
        비트 = _계단비교(c, 항들, 편향, f32(차한계), 시험, 반올림비트로끝)
    c.범위선언(비트, 0, 1)
    c.격자선언(비트, 1.0)
    if 비트 >= c.원천수:
        c.연산들[비트 - c.원천수].비교비트 = True
    return 비트


def _가장큰부분합(항들: Sequence[항], 편향: float, 범위들) -> float:
    최소 = 최대 = 편향
    큰 = abs(편향)
    for w, k in 항들:
        lo, hi = 범위들[w]
        낮 = k * lo if k >= 0 else k * hi
        높 = k * hi if k >= 0 else k * lo
        최소 += 낮
        최대 += 높
        큰 = max(큰, abs(낮), abs(높), abs(최소), abs(최대))
    return 큰


def _격자비교(c: 회로, 왼: _피연산, 오: _피연산, 항들, 편향, 시험, 반올림비트로끝) -> Optional[int]:
    """emitGridCompare: 두 값이 격자 위면 D = (a-b)/격자 가 정수이므로 정수 비트로 짓는다. 안 되면 None."""
    if 왼.격자 is None or 오.격자 is None:
        return None
    격자 = min(왼.격자, 오.격자)

    def 큰걸음(부호: float, 오프셋: float) -> float:
        return _가장큰부분합([(w, 부호 * k / 격자) for w, k in 항들], 부호 * 편향 / 격자 + 오프셋, c.범위들)

    기록: List[int] = []
    if 반올림비트로끝:
        눈금 = 2.0 ** -24 / 격자
        if 시험 == "equal":
            맞음 = 큰걸음(1, 0) <= 2.0 ** 22 and 큰걸음(-1, 0) <= 2.0 ** 22
        else:
            맞음 = 큰걸음(1, -1 if 시험 == "greater" else 0) <= 2.0 ** 22
        if not (맞음 and 가장작은격자 <= 눈금 <= 가장큰격자):
            return None

        def 원자(부호: float, 오프셋: float) -> int:
            a = c.덧붙이기("boolean", [(w, 부호 * k * 눈금) for w, k in 항들], 0.5 + (부호 * 편향 / 격자 - 오프셋) * 2.0 ** -24,
                         [], 0.0, 반올림유지=True)
            기록.append(a)
            return a

        if 시험 == "equal":
            비트 = c.곱렐루([], 1.0, [(원자(1, 0), 1.0), (원자(-1, 0), 1.0)], -1.0)
            기록.append(비트)
        else:
            비트 = 원자(1, 1 if 시험 == "greater" else 0)
    else:
        배율 = 1.0 / 격자
        if 시험 == "equal":
            맞음 = 큰걸음(1, 0) < 정확걸음 and 큰걸음(-1, 0) < 정확걸음
        else:
            맞음 = 큰걸음(-1, 1 if 시험 == "greater" else 0) < 정확걸음
        if not (맞음 and 배율 <= 가장큰격자):
            return None
        비트 = _정수비트(c, 시험, 기록, lambda 부호, 오프셋: c.덧붙이기(
            "reglu", [], 1.0, [(w, 부호 * k * 배율) for w, k in 항들], 부호 * 편향 / 격자 + 오프셋, 반올림유지=True))
    for w in 기록:
        c._반올림점기록(w, "integer bit")
    return 비트


def _정수비트(c: 회로, 시험: str, 기록: List[int], 경사: Callable[[float, float], int]) -> int:
    """D 가 0 이거나 0 에서 1 이상 떨어진 정수일 때 D>0 / D>=0 / D===0 의 정확한 비트.
    D>=0 은 relu(1 - relu(-D)), D>0 은 relu(1 - relu(1 - D)), D===0 은 relu(1 - relu(D) - relu(-D))."""
    경사들 = [경사(1, 0), 경사(-1, 0)] if 시험 == "equal" else [경사(-1, 1 if 시험 == "greater" else 0)]
    비트 = c.곱렐루([], 1.0, [(r, -1.0) for r in 경사들], 1.0)
    기록.extend(경사들)
    기록.append(비트)
    return 비트


전체끌어올림지수 = 149                                  # fullLiftExponent: 0 이 아닌 모든 FP32 차이(2^-149 까지)를 1 이상으로
반올림단계끌어올림지수 = 104                             # roundingStageLiftExponent


def _계단계획(차한계: float, 끌어올림지수: int) -> List[Tuple[float, float]]:
    """planSignCascade: '2의 거듭제곱을 곱하고 한계로 자르기' 단계 목록 [(배율, 한계)]."""
    한계지수 = _2제곱이상지수(max(차한계, 가장작은격자))
    단계: List[Tuple[float, float]] = []
    이득지수 = 0
    while len(단계) == 0 or 한계지수 > 0 or 이득지수 < 끌어올림지수:
        다음한계 = max(0, 한계지수 - 24)
        여유 = min(127, 24 + 다음한계 - 한계지수)
        배율지수 = min(여유, max(0, 끌어올림지수 - 이득지수))
        단계.append((_두제곱(배율지수), _두제곱(다음한계)))
        한계지수 = 다음한계
        이득지수 += 배율지수
    return 단계


def _2제곱이상지수(값: float) -> int:
    e = math.ceil(math.log2(값))
    while _두제곱(e) < 값:
        e += 1
    while _두제곱(e - 1) >= 값:
        e -= 1
    return e


def _계단비교(c: 회로, 항들, 편향, 차한계, 시험, 반올림비트로끝) -> int:
    """emitCascadeCompare: d = f(a-b) 를 따로 두고, 양수 부분에 2의 거듭제곱을 곱해 1 로 자르는 단계를 반복해
    0 이 아닌 모든 차이를 1 이상으로 끌어올린 뒤 비트로 만든다. 모든 단계가 정확한 값이다."""
    기록: List[int] = []
    if 편향 == 0 and len(항들) == 1:
        차, 차부호 = 항들[0]
    else:
        차 = c.가중합고정(항들, 편향)
        차부호 = 1.0
        기록.append(차)
    단계들 = _계단계획(차한계, 반올림단계끌어올림지수 if 반올림비트로끝 else 전체끌어올림지수)

    def 자르기단계(부호: float, 단계목록) -> int:
        출력 = 차
        for 번호, (배율, 한계) in enumerate(단계목록):
            if 번호 == 0:
                문항 = [(차, 부호 * 차부호 * 배율)]
                곱한양 = c.덧붙이기("reglu", [], 1.0, 문항, 0.0, 반올림유지=True)
                한계위 = c.덧붙이기("reglu", [], 1.0, 문항, -한계, 반올림유지=True)
                곱항 = (곱한양, 1.0)
                기록.append(곱한양)
            else:
                한계위 = c.곱렐루([], 1.0, [(출력, 배율)], -한계)
                곱항 = (출력, 배율)
            출력 = c.가중합고정([곱항, (한계위, -1.0)])
            c.범위선언(출력, 0, 한계)
            기록.append(한계위)
            기록.append(출력)
        return 출력

    if 반올림비트로끝:
        눈금 = 2.0 ** 22
        if 시험 == "greater":
            출력 = 자르기단계(1, 단계들)
            반바로아래 = 0.5 - 2.0 ** -25
            영위 = c.곱렐루([], 1.0, [(출력, 눈금)], 반바로아래)
            일위 = c.곱렐루([], 1.0, [(출력, 눈금)], 반바로아래 - 1)
            점수 = c.가중합([(영위, 1.0), (일위, -1.0)])
            c.범위선언(점수, 0, 1)
            기록.extend([영위, 일위])
            비트 = c.비트반올림(점수)
        else:
            문항 = [(자르기단계(-1, 단계들), -눈금)]
            if 시험 == "equal":
                문항.append((자르기단계(1, 단계들), -눈금))
            점수 = c.곱렐루([], 1.0, 문항, 0.5)
            기록.append(점수)
            비트 = c.비트반올림(점수)
        기록.append(비트)
    else:
        마지막배율 = 단계들[-1][0]
        자를단계 = 단계들[:-1]
        if len(자를단계) == 0:
            비트 = _정수비트(c, 시험, 기록, lambda 부호, 오프셋: c.덧붙이기(
                "reglu", [], 1.0, [(차, 부호 * 차부호 * 마지막배율)], 오프셋, 반올림유지=True))
        elif 시험 == "greater":
            아니다 = c.곱렐루([], 1.0, [(자르기단계(1, 자를단계), -마지막배율)], 1.0)
            비트 = c.곱렐루([], 1.0, [(아니다, -1.0)], 1.0)
            기록.extend([아니다, 비트])
        else:
            문항 = [(자르기단계(-1, 자를단계), -마지막배율)]
            if 시험 == "equal":
                문항.append((자르기단계(1, 자를단계), -마지막배율))
            비트 = c.곱렐루([], 1.0, 문항, 1.0)
            기록.append(비트)
    for w in 기록:
        c._반올림점기록(w, "sign cascade")
    return 비트


def _피연산고르기(c: 회로, 비트: int, 끔: int, 켬: int, 최소값: float, 최대값: float) -> int:
    """on x relu(비트) + off x relu(1-비트), 정확한 비트일 때 고른 쪽이 그대로 나온다 (emitSelectOperand)."""
    고른켬 = c.곱렐루([(켬, 1.0)], 0.0, [(비트, 1.0)], 0.0)
    고른끔 = c.곱렐루([(끔, 1.0)], 0.0, [(비트, -1.0)], 1.0)
    결과 = c.가중합([(고른켬, 1.0), (고른끔, 1.0)])
    c.범위선언(결과, 최소값, 최대값)
    return 결과


def 최소정확(c: 회로, a: int, b: int) -> int:
    """Math.min(a,b) 를 두 값 중 하나 그대로. 동점이면 a. 유한한 범위 선언이 필요하다."""
    a작다 = 비교(c, a, "<=", b)
    ar, br = _비교피연산(c, a).범위, _비교피연산(c, b).범위
    return _피연산고르기(c, a작다, b, a, min(ar[0], br[0]), min(ar[1], br[1]))


def 최대정확(c: 회로, a: int, b: int) -> int:
    a크다 = 비교(c, a, ">=", b)
    ar, br = _비교피연산(c, a).범위, _비교피연산(c, b).범위
    return _피연산고르기(c, a크다, b, a, max(ar[0], br[0]), max(ar[1], br[1]))


def 자르기정확(c: 회로, 값: int, 하한: int, 상한: int) -> int:
    """Math.min(Math.max(값, 하한), 상한)."""
    return 최소정확(c, 최대정확(c, 값, 하한), 상한)


# --- 후보 중 고르기 ---
def _증명된비트(c: 회로, wire: int) -> bool:
    """isProvenBit: 정확히 0/1 임이 선언·구성으로 증명된 wire (0..1 범위만으로는 부족하다)."""
    대기 = [wire]
    본 = set()
    while 대기:
        지금 = 대기.pop()
        if 지금 in 본:
            continue
        본.add(지금)
        if _구성상비트(c, 지금):
            continue
        읽기 = c.연산들[지금 - c.원천수].읽기 if 지금 >= c.원천수 else None
        if 읽기 is None:
            return False
        대기.extend(_닿는후보(읽기))
    return True


def _구성상비트(c: 회로, wire: int) -> bool:
    lo, hi = c.범위들[wire]
    if lo == hi and lo in (0, 1):
        return True
    if wire >= c.원천수:
        op = c.연산들[wire - c.원천수]
        if op.종류 == "boolean" or op.비교비트:
            return True
    return any(wire in g.구성 for g in c.원핫묶음들)


def _닿는후보(읽기: 표읽기정보) -> List[int]:
    후보 = 읽기.표.후보
    개수 = len(후보)
    최저 = max(-1, min(개수, _바닥(읽기.인덱스범위[0])))
    최고 = max(-1, min(개수, _바닥(읽기.인덱스범위[1])))
    닿음 = [후보[p] for p in range(max(최저, 0), min(최고, 개수 - 1) + 1)]
    if 최저 < 0 and 읽기.아래 == "clamp":
        닿음.append(후보[0])
    if 최고 > 개수 - 1 and 읽기.위 == "clamp":
        닿음.append(후보[개수 - 1])
    return 닿음


def 최댓값고르기(c: 회로, 점수들: Sequence[int], 하나: int) -> Tuple[List[int], int]:
    """점수 중 최댓값의 자리를 원핫으로 고른다 (토너먼트, 동점이면 왼쪽). 점수는 0..1 범위여야 하고 하나 = 값이 1 인 wire.
    반환 = (선택 원핫 wire 목록, 최고 점수 wire)."""
    _확인(len(점수들) > 0, "argmax needs at least one score")
    ulo, uhi = c.범위들[하나]
    _확인(ulo == 1 and uhi == 1, "argmax unit must equal one")
    층: List[Any] = []
    for 번호, s in enumerate(점수들):
        lo, hi = c.범위들[s]
        _확인(lo >= 0 and hi <= 1, "argmax scores must be within zero and one")
        층.append({"점수": s, "항목": 번호})
    while len(층) > 1:
        다음: List[Any] = []
        for i in range(0, len(층), 2):
            왼 = 층[i]
            오 = 층[i + 1] if i + 1 < len(층) else None
            if 오 is None:
                다음.append(왼)
                continue
            비교편향 = 0.5000000596046448               # FP32 한 칸 위: 동점이면 왼쪽이 이긴다
            비교배율 = 0.4999999403953552
            비교식 = c.가중합([(왼["점수"], 비교배율), (오["점수"], -비교배율)], 비교편향)
            c.범위선언(비교식, 0, 1)
            왼이김 = c.비트반올림(비교식)
            다음.append({"점수": 선택(c, 왼이김, 오["점수"], 왼["점수"]), "왼이김": 왼이김, "왼": 왼, "오": 오})
        층 = 다음
    뿌리 = 층[0]
    선택열: List[Optional[int]] = [None] * len(점수들)
    _토너먼트길(c, 뿌리, 하나, 선택열)
    c.원핫선언(선택열)                                   # 토너먼트가 단위 하나를 한 길로만 보낸다 = 구성상 정확한 원핫
    return 선택열, 뿌리["점수"]


def _토너먼트길(c: 회로, 마디, 길: int, 선택열) -> None:
    if "항목" in 마디:
        선택열[마디["항목"]] = 길
        return
    왼길 = c.곱(길, 마디["왼이김"])
    오길 = c.가중합([(길, 1.0), (왼길, -1.0)])
    c.범위선언(오길, 0, 1)
    _토너먼트길(c, 마디["왼"], 왼길, 선택열)
    _토너먼트길(c, 마디["오"], 오길, 선택열)


def 첫활성고르기(c: 회로, 활성: int, 후보들: Sequence[int]) -> List[int]:
    """활성 비트가 켜졌을 때 후보 질량이 가장 큰(동점이면 왼쪽) 자리를 원핫(또는 모두 0)으로 고른다 (emitFirstActive).
    활성과 후보가 모두 증명된 비트일 때만 원핫 묶음으로 선언한다."""
    if len(후보들) == 0:
        return []
    lo, hi = c.범위들[활성]
    _확인(lo >= 0 and hi <= 1, "winner selection must be gated within zero and one")
    층: List[Any] = []
    for 번호, m in enumerate(후보들):
        lo, hi = c.범위들[m]
        _확인(lo >= 0 and hi <= 1, "winner candidates must be within zero and one")
        층.append({"질량": m, "항목": 번호})
    while len(층) > 1:
        다음: List[Any] = []
        for i in range(0, len(층), 2):
            왼 = 층[i]
            오 = 층[i + 1] if i + 1 < len(층) else None
            다음.append(왼 if 오 is None else {"질량": 최대(c, 왼["질량"], 오["질량"]), "왼": 왼, "오": 오})
        층 = 다음
    뿌리 = 층[0]
    선택열: List[Optional[int]] = [None] * len(후보들)
    _승자길(c, 뿌리, c.곱(활성, 뿌리["질량"]), 선택열)
    if _증명된비트(c, 활성) and all(_증명된비트(c, m) for m in 후보들):
        if len(set(선택열)) == len(선택열):
            c.원핫선언(선택열, True)
    return 선택열


def _승자길(c: 회로, 마디, 길: int, 선택열) -> None:
    if "항목" in 마디:
        선택열[마디["항목"]] = 길
        return
    왼길 = c.곱(길, 마디["왼"]["질량"])
    오길 = c.가중합([(길, 1.0), (왼길, -1.0)])
    c.범위선언(오길, 0, 1)
    _승자길(c, 마디["왼"], 왼길, 선택열)
    _승자길(c, 마디["오"], 오길, 선택열)


# ---------------------------------------------------------------------------
# 8. 칸 선언 (cells.ts)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class 칸명세:
    정책: str                                           # constant | input | event | state
    범위: Tuple[float, float]
    초기: float
    정확비트: bool
    격자: Optional[float]


@dataclass(frozen=True)
class _원핫명세:
    구성: Tuple[칸명세, ...]
    모두0허용: bool = False
    회로에선언: bool = True


def _칸(정책, 범위, 정확비트, 초기=0.0, 격자=None) -> 칸명세:
    _확인(범위[0] <= 범위[1], f"a cell's range is inverted: {범위[0]}..{범위[1]}")
    return 칸명세(정책, (float(범위[0]), float(범위[1])), float(초기), 정확비트, 격자)


def 상수칸(값: float, 범위, 격자: Optional[float] = None) -> 칸명세:
    return _칸("constant", 범위, False, 값, 격자)


def 입력칸(범위, 초기: float = 0.0, 격자: Optional[float] = None) -> 칸명세:
    return _칸("input", 범위, False, 초기, 격자)


def 입력비트칸(초기: float = 0.0) -> 칸명세:
    return _칸("input", (0, 1), True, 초기)


def 이벤트칸(격자: Optional[float] = None) -> 칸명세:
    return _칸("event", (0, 1), True, 0.0, 격자)


def 상태칸(범위, 초기: float = 0.0, 격자: Optional[float] = None) -> 칸명세:
    return _칸("state", 범위, False, 초기, 격자)


def 상태비트칸(초기: float = 0.0, 격자: Optional[float] = None) -> 칸명세:
    return _칸("state", (0, 1), True, 초기, 격자)


def 원핫칸묶음(구성, 모두0허용=False, 회로에선언=True) -> _원핫명세:
    """정확히 하나만 1 인 칸 묶음 (원본 oneHot). 회로에선언=False 면 검사기만 확인하고 컴파일러 최적화는 안 쓴다."""
    _확인(all(m.정확비트 for m in 구성), "one-hot members must be exact bits, e.g. stateBit()")
    return _원핫명세(tuple(구성), 모두0허용, 회로에선언)


class 칸값오류(ValueError):
    def __init__(self, 메시지: str, 위치: Optional[int] = None):
        super().__init__(메시지)
        self.위치 = 위치


@dataclass
class _선언칸:
    이름: str
    명세: 칸명세
    다음: Optional[int] = None


@dataclass
class _규칙:
    이름: str
    종류: str                                           # oneHot | atMostOne
    구성: List[int]
    모두0허용: bool
    회로에선언: bool


def _잎들(구조: Any, 경로: str, 잎: List[Tuple[str, int]]) -> List[Tuple[str, int]]:
    if isinstance(구조, (int, np.integer)) and not isinstance(구조, bool):
        잎.append((경로, int(구조)))
    elif isinstance(구조, (list, tuple)):
        for i, x in enumerate(구조):
            _잎들(x, f"{경로}[{i}]", 잎)
    else:
        _확인(isinstance(구조, dict), "an output holds wires, lists and objects")
        for k, v in 구조.items():
            _잎들(v, k if 경로 == "" else f"{경로}.{k}", 잎)
    return 잎


def _잎바꾸기(구조: Any, 바꿈: Callable[[int], Any]) -> Any:
    if isinstance(구조, (int, np.integer)) and not isinstance(구조, bool):
        return 바꿈(int(구조))
    if isinstance(구조, (list, tuple)):
        return [_잎바꾸기(x, 바꿈) for x in 구조]
    return {k: _잎바꾸기(v, 바꿈) for k, v in 구조.items()}


def _짝잎(저장: Any, 다음: Any, 경로: str, 짝: List[Tuple[int, int]]) -> None:
    곳 = "" if 경로 == "" else f" at {경로}"
    if isinstance(저장, (int, np.integer)) and not isinstance(저장, bool):
        _확인(isinstance(다음, (int, np.integer)) and not isinstance(다음, bool), f"next state{곳} must be a wire")
        짝.append((int(저장), int(다음)))
    elif isinstance(저장, (list, tuple)):
        _확인(isinstance(다음, (list, tuple)) and len(다음) == len(저장), f"next state{곳} must be a list of {len(저장)}")
        for i, (s, n) in enumerate(zip(저장, 다음)):
            _짝잎(s, n, f"{경로}[{i}]", 짝)
    else:
        _확인(isinstance(저장, dict), "stored state holds wires, lists and objects")
        _확인(isinstance(다음, dict), f"next state{곳} must be an object")
        _확인(sorted(저장) == sorted(다음), f"next state{곳} has fields {sorted(다음)} but the stored struct has {sorted(저장)}")
        for k in sorted(저장):
            _짝잎(저장[k], 다음[k], k if 경로 == "" else f"{경로}.{k}", 짝)


class 칸표:
    """프로그램이 읽고 쓰는 모든 숫자의 표 (원본 createSourceTable). 선언 -> 회로만들기 -> 동작 짓기 -> 다음 -> 마침 순서."""

    def __init__(self):
        self._칸들: List[_선언칸] = []
        self._규칙들: List[_규칙] = []
        self._회로: Optional[회로] = None
        self._마침 = False

    def _펼치기(self, 이름: str, 명세: Any) -> Any:
        if isinstance(명세, 칸명세):
            self._칸들.append(_선언칸(이름, 명세))
            return len(self._칸들) - 1
        if isinstance(명세, _원핫명세):
            구성 = [self._펼치기(f"{이름}[{i}]", m) for i, m in enumerate(명세.구성)]
            self._규칙들.append(_규칙(이름, "oneHot", 구성, 명세.모두0허용, 명세.회로에선언))
            return 구성
        if isinstance(명세, (list, tuple)):
            return [self._펼치기(f"{이름}[{i}]", x) for i, x in enumerate(명세)]
        _확인(isinstance(명세, dict), "a cell spec is a cell, a one-hot group, a list or a dict")
        결과 = {}
        for k, v in 명세.items():
            결과[k] = self._펼치기(k if 이름 == "" else f"{이름}.{k}", v)
        return 결과

    def 선언(self, 명세: Any, 이름: str = "") -> Any:
        _확인(self._회로 is None, "declare every cell before createCircuit")
        return self._펼치기(이름, 명세)

    def 최대하나(self, 이름: str, 구성: Sequence[int]) -> None:
        _확인(self._회로 is None, "add rules before createCircuit")
        _확인(all(self._칸들[m].명세.정확비트 for m in 구성), f"{이름}: members must be exact bits")
        self._규칙들.append(_규칙(이름, "atMostOne", list(구성), True, False))

    @property
    def 크기(self) -> int:
        return len(self._칸들)

    def 이름(self, wire: int) -> str:
        return self._칸들[wire].이름 if 0 <= wire < len(self._칸들) else f"wire {wire}"

    def 정책(self, wire: int) -> Optional[str]:
        return self._칸들[wire].명세.정책 if 0 <= wire < len(self._칸들) else None

    def 회로만들기(self) -> 회로:
        _확인(self._회로 is None, "createCircuit may only run once")
        c = 회로(len(self._칸들))
        for i, 칸 in enumerate(self._칸들):
            w = c.원천(i)
            c.범위선언(w, 칸.명세.범위[0], 칸.명세.범위[1])
            if 칸.명세.격자 is not None:
                c.격자선언(w, 칸.명세.격자)
            if 칸.명세.정확비트:
                c.비트선언(w)
        for r in self._규칙들:
            if r.회로에선언:
                c.원핫선언(r.구성, r.모두0허용)
        self._회로 = c
        return c

    def 다음(self, 저장: Any, 다음값: Any) -> None:
        """상태 칸마다 다음 틱에 들어갈 값의 wire 를 짝짓는다 (필드 이름/번호로)."""
        _확인(self._회로 is not None, "call createCircuit before table.next")
        _확인(not self._마침, "table.next after finish has no effect")
        폭 = self._회로.폭
        짝: List[Tuple[int, int]] = []
        _짝잎(저장, 다음값, "", 짝)
        본 = set()
        for w, n in 짝:
            칸 = self._칸들[w] if 0 <= w < len(self._칸들) else None
            _확인(칸 is not None, f"wire {w} is not a source cell")
            _확인(칸.명세.정책 == "state", f"{칸.이름} is not a state cell")
            _확인(칸.다음 is None and w not in 본, f"{칸.이름} already has a next value")
            _확인(0 <= n < 폭, f"the next value of {칸.이름} is not a wire of the circuit")
            본.add(w)
        for w, n in 짝:
            self._칸들[w].다음 = n

    def 마침(self):
        """{'회로','다음원천','초기원천','검사기'} 를 돌려준다 (출력은 부르는 쪽이 '출력' 키로 더한다). 다음값을 못 받은 상태 칸이 있으면 오류.
        다음원천[i] = 칸 i 가 다음 틱에 가질 값의 wire (상수/입력은 자기 자신, 이벤트는 상수 0, 상태는 짝지은 값)."""
        _확인(self._회로 is not None, "call createCircuit before finish")
        _확인(not self._마침, "finish may only run once")
        빠진 = [칸.이름 for 칸 in self._칸들 if 칸.명세.정책 == "state" and 칸.다음 is None]
        _확인(len(빠진) == 0, f"{', '.join(빠진)} never received a next value")
        self._마침 = True
        c = self._회로
        영 = c.상수(0.0) if any(칸.명세.정책 == "event" for 칸 in self._칸들) else None
        다음원천 = [영 if 칸.명세.정책 == "event" else (칸.다음 if 칸.다음 is not None else c.원천(i))
                  for i, 칸 in enumerate(self._칸들)]
        초기 = np.array([칸.명세.초기 for 칸 in self._칸들], dtype=np.float32)
        검사 = self._검사기만들기()
        검사(초기)
        return {"회로": c, "다음원천": 다음원천, "초기원천": 초기, "검사기": 검사, "칸표": self}

    def _검사기만들기(self) -> Callable[[np.ndarray], None]:
        칸들 = self._칸들
        규칙들 = self._규칙들
        최소 = np.array([칸.명세.범위[0] for 칸 in 칸들], dtype=np.float64)
        최대 = np.array([칸.명세.범위[1] for 칸 in 칸들], dtype=np.float64)
        비트칸 = [i for i, 칸 in enumerate(칸들) if 칸.명세.정확비트]
        격자칸 = [(i, 칸.명세.격자) for i, 칸 in enumerate(칸들) if 칸.명세.격자 is not None]

        def 검사(원천: np.ndarray) -> None:
            원 = np.asarray(원천)
            _확인(원.shape[0] == len(칸들), f"the table holds {원.shape[0]} numbers, but {len(칸들)} cells are declared")
            x = 원.astype(np.float64)
            for i in range(len(칸들)):
                v = x[i]
                if not np.all((v >= 최소[i]) & (v <= 최대[i]) & np.isfinite(v)):
                    값 = v if np.ndim(v) == 0 else v[np.where(~((v >= 최소[i]) & (v <= 최대[i]) & np.isfinite(v)))[0][0]]
                    raise 칸값오류(f"{칸들[i].이름} must be finite and within {최소[i]}..{최대[i]}, got {값}", i)
            for i in 비트칸:
                if not np.all((x[i] == 0) | (x[i] == 1)):
                    raise 칸값오류(f"{칸들[i].이름} must be exactly 0 or 1, got {x[i]}", i)
            for i, g in 격자칸:
                if not np.all(x[i] / g == np.floor(x[i] / g)):
                    raise 칸값오류(f"{칸들[i].이름} must be a multiple of {g}, got {x[i]}", i)
            for r in 규칙들:
                질량 = np.zeros_like(x[0])
                for m in r.구성:
                    질량 = 질량 + x[m]
                정상 = (질량 <= 1) if r.종류 == "atMostOne" else ((질량 == 1) | ((질량 == 0) if r.모두0허용 else False))
                if not np.all(정상):
                    raise 칸값오류(f"{r.이름} breaks its {r.종류} rule with mass {질량}")

        return 검사


# ---------------------------------------------------------------------------
# 9. 평가기와 틱 루프
# ---------------------------------------------------------------------------
class 평가기:
    """원천 표를 검사하고 한 번 평가해 (다음값, 출력) 을 돌려준다 (원본 createEvaluator).
    방식 = '기준'(기준 평가기, 모든 연산) | '행렬' | '순차'(torch). 뿌리 = 다음원천 + 출력 잎."""

    def __init__(self, c: 회로, 다음원천: Sequence[int], 검사기, 출력: Any, 방식: str = "기준", 밀집: bool = False, 장치: str = "cpu"):
        self.회로 = c
        self.다음원천 = list(다음원천)
        self.검사기 = 검사기
        self.출력 = 출력
        self.출력잎 = _잎들(출력, "", [])
        self.뿌리 = self.다음원천 + [w for _, w in self.출력잎]
        self.방식 = 방식
        self.프로그램 = 컴파일(c, self.뿌리)
        self._토치 = None if 방식 == "기준" else 토치실행기(self.프로그램, 방식, 밀집, 장치)

    def __call__(self, 원천: np.ndarray):
        self.검사기(원천)
        if self._토치 is None:
            값 = 기준평가(self.회로, 원천)[self.뿌리]
        else:
            값 = self._토치.run(원천)
        다음 = 값[: len(self.다음원천)]
        try:
            self.검사기(다음)
        except 칸값오류:
            raise
        n = len(self.다음원천)
        for k, (경로, _) in enumerate(self.출력잎):
            if not np.all(np.isfinite(값[n + k])):
                raise 칸값오류(f"output {경로} must be finite, got {값[n + k]}")
        위치 = [n]

        def 꺼내기(_w: int):
            v = 값[위치[0]]
            위치[0] += 1
            return v

        return 다음, _잎바꾸기(self.출력, 꺼내기)


def 평가기만들기(만든것: Dict[str, Any], 방식: str = "기준", 밀집: bool = False, 장치: str = "cpu") -> 평가기:
    """만든것 = {'회로', '다음원천', '검사기', '출력'}."""
    return 평가기(만든것["회로"], 만든것["다음원천"], 만든것["검사기"], 만든것["출력"], 방식, 밀집, 장치)


class 틱기계:
    """호스트 틱 루프: 원천 표에 입력 쓰기 -> 평가 1회 -> 다음값을 표에 되써넣기 (원본 template/toggle.ts 의 machine.step).
    망 안에는 되먹임이 없고, 기억은 전부 이 표의 칸이다. 입력은 {wire: 값} 으로 준다 (이벤트 칸은 1 로 세우면 프로그램이 0 으로 지운다)."""

    def __init__(self, 만든것: Dict[str, Any], 방식: str = "기준", 밀집: bool = False, 장치: str = "cpu"):
        self.만든것 = 만든것
        self.평가 = 평가기만들기(만든것, 방식, 밀집, 장치)
        self.원천 = np.array(만든것["초기원천"], dtype=np.float32)

    def 틱(self, 입력: Optional[Dict[int, float]] = None, 되쓰기: bool = True):
        """입력을 (되쓰기 면 원본 표에, 아니면 복사본에) 쓰고 평가한다. 출력을 돌려준다."""
        표 = self.원천 if 되쓰기 else self.원천.copy()
        for w, v in (입력 or {}).items():
            표[w] = np.float32(v)
        다음, 출력 = self.평가(표)
        if 되쓰기:
            self.원천[:] = 다음
        return 출력


# ---------------------------------------------------------------------------
# 10. 회로 파일 (.hwc) - 컴파일된 층별 회로를 실행기와 분리해 쓰고 읽는다 (우리 쪽 추가, 모바일 우선)
# ---------------------------------------------------------------------------
# 모든 수는 리틀엔디언. f32 = IEEE754 단정밀, u32/i32 = 32비트 정수. 모든 항목이 4바이트 정렬이다.
#
# [머리] 64바이트 고정
#   0   8  마법 문자열 "HWCIRC\0\0"
#   8   4  u32 판 번호 (지금 1). 읽는 쪽은 자기가 아는 판보다 높으면 거부하고, 같거나 낮으면 읽는다.
#  12   4  u32 머리 바이트 수 (지금 64). 나중 판이 머리 끝에 항목을 덧붙여도 옛 읽기는 이 값만큼 건너뛴다.
#  16   4  u32 원천수 (입력칸+상태칸+상수칸+이벤트칸 전부, 값 배열 앞쪽)
#  20   4  u32 값수 (원천 + 살아있는 연산 = 틱마다 계산해 쓰는 값 수, 묶음 위치 0..값수-1)
#  24   4  u32 폭 (원래 회로의 wire 총수, wire 번호의 상한)
#  28   4  u32 층수
#  32   4  u32 칸수 (칸 표 항목 수, 칸 표가 없으면 0)
#  36   4  u32 뿌리수
#  40   4  u32 출력수
#  44   4  u32 구획수
#  48  16  예약 (0)
# [구획 목록] 머리 바로 뒤, 구획수 x 12바이트 = (u32 번호, u32 파일 안 시작 위치, u32 바이트 수).
#   모르는 구획 번호는 건너뛴다. 나중 판은 새 구획을 덧붙이기만 하고 옛 구획 모양은 안 바꾼다(칸을 더해도 옛 파일을 읽는다).
# [구획 1 순서] i32 x 값수: 묶음 위치 -> wire 번호 (원천은 0..원천수-1 그대로)
# [구획 2 뿌리] i32 x 뿌리수: 틱 뒤 읽는 wire 번호 (평가기에서는 다음값 + 출력)
# [구획 3 층] u32 층수, 이어서 층마다:
#     u32 x 8 = 입력수, 출력수, 행수(출력 행 + 문 행 + 읽기 행), 항수, 문행수, 비트행수, 읽기수, 예약
#     i32 x 입력수            이 층이 읽는 값의 묶음 위치 (CSR 의 열 번호가 이 목록의 자리)
#     f32 x 행수              편향 (행 = [출력 행 0..출력수-1][문 행 x 문행수][읽기 행 x 읽기수])
#     u32 x (행수+1)          행 시작 (CSR 행 오프셋, 항 자리)
#     u32 x 항수              열 (입력 목록 자리)
#     f32 x 항수              가중치. 행 안 항 순서가 곧 더하는 순서다 (편향에서 시작해 곱해 반올림, 더해 반올림, 순서대로)
#     u8  x 출력수 (4바이트 맞춤으로 0 채움)  연산 종류: 0 가중합, 1 곱렐루, 2 비트반올림, 3 표읽기
#     읽기수 번 { u32 플래그(1 = 아래 범위 밖이면 0, 2 = 위 범위 밖이면 0), u32 후보수, i32 x 후보수 = 후보 묶음 위치 }
#   종류 1 인 출력 행 k번째(오름차순)의 문 행 = 출력수 + k, 값 = 행값 x max(0, 문 행값).
#   종류 2 인 행 = (값 + 8388609) - 8388609 (f32 로 각 단계 반올림). 종류 3 인 행 k번째의 읽기 행 = 출력수 + 문행수 + k,
#   그 행 값의 바닥(f64)을 번호로 후보를 반올림 없이 복사한다 (범위 밖 = 가까운 끝 또는 플래그 따라 +0, 숫자가 아니면 NaN).
#   종류 3 인 행 자신의 가중합(왼쪽) 행은 쓰지 않는다 (항 0개).
# [구획 4 칸] 칸수 x 32바이트: u8 정책(0 상수, 1 입력, 2 이벤트, 3 상태), u8 플래그(1 = 정확한 0/1 비트), u16 예약,
#     f32 초기값, f32 최소, f32 최대, i32 다음값 wire (상수/입력은 자기 자신, 이벤트는 상수 0 wire, 상태는 짝지은 wire),
#     u32 이름 시작(구획 6 안), u32 이름 바이트 수, u32 예약
# [구획 5 출력] 출력수 x 12바이트: i32 wire, u32 이름 시작(구획 6 안), u32 이름 바이트 수
# [구획 6 글자] UTF-8 이름 모음
# 구획 1~3 이 있으면 돌릴 수 있고, 4~6 은 이름·닫힌 고리(상태 되쓰기)용이다.
_파일마법 = b"HWCIRC\x00\x00"
_파일판 = 1
_머리바이트 = 64
_정책번호 = {"constant": 0, "input": 1, "event": 2, "state": 3}
_종류번호 = {"affine": 0, "reglu": 1, "boolean": 2, "index": 3}


def 회로내보내기(컴파일결과: Any, 경로: str, 출력: Any = None) -> int:
    """컴파일된 회로를 파일로 쓴다. 컴파일결과 = 컴파일(회로, 뿌리) 의 프로그램, 또는 칸표.마침() 이 돌려준 dict(+ '출력').
    dict 이면 평가기와 같은 뿌리(다음원천 + 출력 잎)로 컴파일하고 칸 표(구획 4)와 출력 표(구획 5)도 쓴다.
    프로그램만 주면 칸 표는 비운다 (출력 인자로 출력 구조는 줄 수 있다). 쓴 바이트 수를 돌려준다."""
    칸들: List[_선언칸] = []
    다음원천: List[int] = []
    출력잎: List[Tuple[str, int]] = []
    if isinstance(컴파일결과, dict):
        만든것 = 컴파일결과
        다음원천 = list(만든것["다음원천"])
        출력잎 = _잎들(만든것["출력"] if 출력 is None else 출력, "", []) if ("출력" in 만든것 or 출력 is not None) else []
        P = 컴파일(만든것["회로"], 다음원천 + [w for _, w in 출력잎])
        if 만든것.get("칸표") is not None:
            칸들 = 만든것["칸표"]._칸들
    else:
        P = 컴파일결과
        if 출력 is not None:
            출력잎 = _잎들(출력, "", [])
    글자 = bytearray()

    def 이름넣기(이름: str) -> Tuple[int, int]:
        b = 이름.encode("utf-8")
        시작 = len(글자)
        글자.extend(b)
        return 시작, len(b)

    구획: Dict[int, bytes] = {}
    구획[1] = np.asarray(P.wire순서, dtype="<i4").tobytes()
    구획[2] = np.asarray(P.뿌리, dtype="<i4").tobytes()
    층바이트 = bytearray(np.array([len(P.층들)], dtype="<u4").tobytes())
    for L in P.층들:
        행수 = len(L.편향)
        종류 = np.zeros(L.출력수, dtype=np.uint8)
        for r in L.문행:
            종류[r] = 1
        for r in L.비트행:
            종류[r] = 2
        읽기행 = {r for r, _, _, _, _ in L.읽기들}
        for r in 읽기행:
            종류[r] = 3
        # 읽기 행의 왼쪽 가중합은 항 0개여야 한다 (컴파일러가 문/편향만 인덱스 행에 둔다)
        for r in 읽기행:
            _확인(int(L.행오프셋[r + 1] - L.행오프셋[r]) == 0, "an index read row must have no left terms")
        머리 = np.array([len(L.입력위치), L.출력수, 행수, len(L.열), len(L.문행), len(L.비트행), len(L.읽기들), 0], dtype="<u4")
        층바이트 += 머리.tobytes()
        층바이트 += np.asarray(L.입력위치, dtype="<i4").tobytes()
        층바이트 += np.asarray(L.편향, dtype="<f4").tobytes()
        층바이트 += np.asarray(L.행오프셋, dtype="<u4").tobytes()
        층바이트 += np.asarray(L.열, dtype="<u4").tobytes()
        층바이트 += np.asarray(L.가중치, dtype="<f4").tobytes()
        층바이트 += 종류.tobytes() + b"\x00" * ((-L.출력수) % 4)
        for r, ir, az, uz, cp in sorted(L.읽기들, key=lambda x: x[0]):
            층바이트 += np.array([(1 if az else 0) | (2 if uz else 0), len(cp)], dtype="<u4").tobytes()
            층바이트 += np.asarray(cp, dtype="<i4").tobytes()
    구획[3] = bytes(층바이트)
    if 칸들:
        칸바이트 = bytearray()
        for i, 칸 in enumerate(칸들):
            시작, 길이 = 이름넣기(칸.이름)
            다음 = 다음원천[i] if 다음원천 else (칸.다음 if (칸.명세.정책 == "state" and 칸.다음 is not None) else i)
            칸바이트 += struct.pack("<BBHfffiIII", _정책번호[칸.명세.정책], 1 if 칸.명세.정확비트 else 0, 0,
                                  float(np.float32(칸.명세.초기)), float(np.float32(칸.명세.범위[0])), float(np.float32(칸.명세.범위[1])),
                                  int(다음), 시작, 길이, 0)
        구획[4] = bytes(칸바이트)
    if 출력잎:
        출력바이트 = bytearray()
        for 이름, w in 출력잎:
            시작, 길이 = 이름넣기(이름)
            출력바이트 += struct.pack("<iII", int(w), 시작, 길이)
        구획[5] = bytes(출력바이트)
    구획[6] = bytes(글자)
    번호들 = sorted(구획)
    위치 = _머리바이트 + 12 * len(번호들)
    목록 = bytearray()
    본문 = bytearray()
    for n in 번호들:
        목록 += struct.pack("<III", n, 위치 + len(본문), len(구획[n]))
        본문 += 구획[n]
        본문 += b"\x00" * ((-len(구획[n])) % 4)
    머리 = _파일마법 + struct.pack("<IIIIIIIIII", _파일판, _머리바이트, P.원천수, P.값수, P.폭, len(P.층들),
                                  len(칸들), len(P.뿌리), len(출력잎), len(번호들))
    머리 += b"\x00" * (_머리바이트 - len(머리))
    자료 = bytes(머리) + bytes(목록) + bytes(본문)
    임시 = 경로 + ".tmp"
    with open(임시, "wb") as f:
        f.write(자료)
    os.replace(임시, 경로)
    return len(자료)


def 회로읽기(경로: str) -> Dict[str, Any]:
    """회로 파일을 읽어 넘파이 배열 묶음으로 돌려준다 (왕복 시험과 점검용, 실행기는 아니다). 아는 판보다 높으면 거부한다."""
    with open(경로, "rb") as f:
        b = f.read()
    _확인(b[:8] == _파일마법, "not a handwired circuit file")
    판, 머리바이트, 원천수, 값수, 폭, 층수, 칸수, 뿌리수, 출력수, 구획수 = struct.unpack_from("<IIIIIIIIII", b, 8)
    _확인(판 <= _파일판, f"circuit file version {판} is newer than this reader ({_파일판})")
    목록 = {}
    for k in range(구획수):
        n, 시작, 길이 = struct.unpack_from("<III", b, 머리바이트 + 12 * k)
        목록[n] = (시작, 길이)

    def 배열(n, dtype, 개수=None):
        시작, 길이 = 목록[n]
        return np.frombuffer(b, dtype=dtype, count=길이 // np.dtype(dtype).itemsize if 개수 is None else 개수, offset=시작)

    결과: Dict[str, Any] = {"판": 판, "원천수": 원천수, "값수": 값수, "폭": 폭,
                          "wire순서": 배열(1, "<i4").copy(), "뿌리": 배열(2, "<i4").copy()}
    시작, _ = 목록[3]
    층수2, = struct.unpack_from("<I", b, 시작)
    _확인(층수2 == 층수, "layer count mismatch")
    위치 = 시작 + 4
    층들 = []

    def 읽기(dtype, 개수):
        nonlocal 위치
        a = np.frombuffer(b, dtype=dtype, count=개수, offset=위치).copy()
        위치 += a.nbytes
        return a

    for _ in range(층수):
        입력수, 출력수_, 행수, 항수, 문행수, 비트행수, 읽기수, _예약 = struct.unpack_from("<8I", b, 위치)
        위치 += 32
        층_ = {"입력위치": 읽기("<i4", 입력수), "출력수": 출력수_, "편향": 읽기("<f4", 행수), "행오프셋": 읽기("<u4", 행수 + 1),
              "열": 읽기("<u4", 항수), "가중치": 읽기("<f4", 항수)}
        층_["종류"] = 읽기("u1", 출력수_)
        위치 += (-출력수_) % 4
        읽기들 = []
        for _k in range(읽기수):
            플래그, 후보수 = struct.unpack_from("<II", b, 위치)
            위치 += 8
            읽기들.append((플래그, 읽기("<i4", 후보수)))
        층_["읽기"] = 읽기들
        층_["문행수"] = 문행수
        층_["비트행수"] = 비트행수
        층들.append(층_)
    결과["층들"] = 층들
    글자 = b[목록[6][0]: 목록[6][0] + 목록[6][1]] if 6 in 목록 else b""
    칸들 = []
    if 4 in 목록:
        시작, _ = 목록[4]
        for i in range(칸수):
            정책, 플래그, _p, 초기, lo, hi, 다음, 이시작, 이길이, _r = struct.unpack_from("<BBHfffiIII", b, 시작 + 32 * i)
            칸들.append({"정책": 정책, "비트": bool(플래그 & 1), "초기": 초기, "최소": lo, "최대": hi, "다음": 다음,
                       "이름": 글자[이시작:이시작 + 이길이].decode("utf-8")})
    결과["칸"] = 칸들
    출력들 = []
    if 5 in 목록:
        시작, _ = 목록[5]
        for i in range(출력수):
            w, 이시작, 이길이 = struct.unpack_from("<iII", b, 시작 + 12 * i)
            출력들.append({"wire": w, "이름": 글자[이시작:이시작 + 이길이].decode("utf-8")})
    결과["출력"] = 출력들
    return 결과
