#!/usr/bin/env python3
"""JSON 회로를 순서 보존 Handwired 회로로 다시 짓고 f32 비트를 대조한다."""
import argparse
import json
import math
import os
from pathlib import Path
import struct
import sys

os.environ['OMP_NUM_THREADS'] = '2'
sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import numpy as np
except ImportError:
    sys.stderr.write("numpy 가 없는 파이썬입니다 (" + sys.executable + "). numpy 가 있는 파이썬을 HW_PYTHON 으로 알려 주세요. 예: HW_PYTHON=/경로/python node tools/hw.js export ... "
                     "(또는 ~/.config/hwblocks/python 에 경로 한 줄). 찾는 규칙은 tools/hw_env.js 한 곳입니다.\n")
    raise SystemExit(2)
import handwired_core as H  # 기준 구현 사본(원본 <내부 저장소>/scopelib/handwired_core.py, 대조 tools/core_copy_check.py)

MAX = 3.4028234663852886e38


def lower(data):
    used = {p['id'] for p in data['parts']}
    parts, serial = [], 0
    def add(p):
        nonlocal serial
        while '__lower' + str(serial) in used:
            serial += 1
        ident = '__lower' + str(serial)
        serial += 1
        used.add(ident)
        parts.append(dict(id=ident, **p))
        return ident
    def expand(p):
        op, ident = p['op'], p['id']
        def pick(a, b, maximum, target):
            c = add(dict(op='compare', a=a, b=b, relation='>'))
            parts.append(dict(id=target, op='index', index=c, candidates=[b,a] if maximum else [a,b], rangeOperation=dict(a=a,b=b,maximum=maximum)))
        if op in ('min', 'max'):
            pick(p['a'], p['b'], op == 'max', ident)
        elif op == 'abs':
            a = add(dict(op='reglu', terms=[], bias=1, gate=[[p['value'],1]], gateBias=0))
            b = add(dict(op='reglu', terms=[], bias=1, gate=[[p['value'],-1]], gateBias=0))
            parts.append(dict(p, op='affine', terms=[[a,1],[b,1]], bias=0))
        elif op == 'clamp':
            if not (math.isfinite(p['low']) and math.isfinite(p['high']) and p['low'] <= p['high']):
                raise ValueError('자르기의 아래 값은 위 값보다 클 수 없습니다.')
            lo = add(dict(op='constant', value=p['low']))
            hi = add(dict(op='constant', value=p['high']))
            mid = add(dict(op='max', a=p['value'], b=lo))
            expand(parts.pop())
            pick(mid, hi, False, ident)
        elif op == 'divide':
            d = p['divisor']
            if not (math.isfinite(d) and d > 0 and math.log2(d).is_integer() and H.f32(d) == d and math.isfinite(H.f32(1/d))):
                raise ValueError('나누기는 양수인 2의 거듭제곱 f32 상수만 됩니다.')
            parts.append(dict(p, op='affine', terms=[[p['value'],1/d]], bias=-0.0))
        elif op in ('and','or','not'):
            checked = [p['a']] if op == 'not' else [p['a'],p['b']]
            if op == 'not':
                q = dict(op='affine', terms=[[p['a'],-1]], bias=1)
            else:
                product = dict(op='reglu', terms=[[p['a'],1]], bias=0, gate=[[p['b'],1]], gateBias=0)
                q = product if op == 'and' else dict(op='affine', terms=[[p['a'],1],[p['b'],1],[add(product),-1]], bias=0)
            parts.append(dict(p, **q, bitInputs=checked, resultBit=True))
        else:
            parts.append({k:v for k,v in p.items() if k not in ('bitInputs','resultBit','rangeOperation')})
    for p in data['parts']:
        expand(p)
    return dict(data, parts=parts)


def build(data, disabled=frozenset()):
    if data['version'] != 1:
        raise ValueError('지원하지 않는 회로 판입니다.')
    original = data
    data = lower(data)
    table = H.칸표()
    wires = {}
    for cell in data['cells']:
        span = (H.f32(cell.get('min', -MAX)), H.f32(cell.get('max', MAX)))
        spec = (H.입력칸 if cell['policy'] == 1 else H.상태칸)(span, 초기=cell.get('initial', 0), 격자=cell.get('grid'))
        wires[cell['id']] = table.선언(spec, cell['name'])
    circuit = table.회로만들기()
    cell_map = {c['id']: c for c in data['cells']}
    for group in data.get('onehot', []):
        members = group.get('members', [])
        if not isinstance(group.get('name'), str) or not members or len(set(members)) != len(members):
            raise ValueError('방향 입력 묶음이 잘못됐습니다.')
        if any(i not in cell_map or cell_map[i]['policy'] != 1 or cell_map[i].get('min') != 0 or cell_map[i].get('max') != 1 or cell_map[i].get('grid') != 1 for i in members):
            raise ValueError('방향 입력은 0/1 정수 입력 칸이어야 합니다.')
        if sum(cell_map[i].get('initial', 0) for i in members) != 1:
            raise ValueError('방향 입력 처음값은 정확히 하나만 1이어야 합니다.')
        circuit.원핫선언([wires[i] for i in members])
    parts = {p['id']: p for p in data['parts']}
    visiting = set()

    facts = []
    for cell in data['cells']:
        if cell.get('grid') is not None and not H._2제곱격자인가(cell['grid']):
            raise ValueError('칸 격자는 f32인 2의 거듭제곱 양수여야 합니다.')
        w = wires[cell['id']]
        if cell['id'] in disabled:
            circuit.범위들[w] = (-math.inf, math.inf)
            circuit.격자들[w] = None
        facts.append(dict(min=circuit.범위들[w][0], max=circuit.범위들[w][1],
                          grid=circuit.격자들[w], constant=None))

    def low_power(x):
        return math.inf if x == 0 else H._가장낮은2제곱(x)

    def form(terms, bias):
        lo = hi = bias
        grid, size, exact = low_power(bias), abs(bias), True
        for w, k in terms:
            q = facts[w]
            low, high = (q['min'], q['max']) if k > 0 else (q['max'], q['min'])
            lo, hi = H.f32(lo + H.f32(k * low)), H.f32(hi + H.f32(k * high))
            if q['grid'] is None:
                exact = False
            if k != 0:
                grid = min(grid, (q['grid'] or 0) * low_power(k))
            size += abs(k) * max(abs(q['min']), abs(q['max']))
        if math.isnan(lo) or math.isnan(hi):
            lo, hi = -math.inf, math.inf
        if not exact or not math.isfinite(size) or grid < 2 ** -149 or size > 16777216 * grid:
            grid = None
        elif grid == math.inf:
            grid = 2 ** 127
        return dict(min=lo, max=hi, grid=grid, size=size)

    def row_value(terms, bias):
        for w, k in terms:
            if facts[w]['constant'] is None:
                return None
            bias = H.f32(bias + H.f32(k * facts[w]['constant']))
        return bias

    def emit(kind, terms=(), bias=0, gate=(), gate_bias=0, optimize=False):
        terms = [(w, H.f32(k)) for w, k in terms]
        gate = [(w, H.f32(k)) for w, k in gate]
        bias, gate_bias = H.f32(bias), H.f32(gate_bias)
        if kind == 'affine' and optimize:
            while terms and hex32(bias) == '0x00000000' and terms[0][1] == 1:
                w = terms[0][0]
                inner = circuit.연산들[w - len(data['cells'])] if w >= len(data['cells']) else None
                if inner is None or inner.종류 != 'affine' or hex32(inner.왼편향) != '0x00000000' or w in finite:
                    break
                if len(terms) == 1:
                    return w
                if len(inner.왼항) > 1:
                    break
                terms = list(inner.왼항) + terms[1:]
            while terms and facts[terms[0][0]]['constant'] is not None:
                w, k = terms[0]
                value = H.f32(bias + H.f32(k * facts[w]['constant']))
                if not math.isfinite(value):
                    break
                bias, terms = value, terms[1:]
        constant = row_value(terms, bias)
        if constant is not None and kind == 'reglu':
            g = row_value(gate, gate_bias)
            constant = None if g is None else H.f32(constant * (g if math.isnan(g) or g > 0 else 0))
        if constant is not None and kind == 'boolean':
            constant = H.f32(H.f32(constant + 8388609) - 8388609)
        if constant is not None and math.isfinite(constant):
            kind, terms, gate, bias, gate_bias = 'affine', [], [], constant, 0
        else:
            constant = None
        left, right = form(terms, bias), form(gate, gate_bias)
        q = dict(left, constant=constant)
        if kind == 'reglu':
            products = [H.f32(x * max(0, y)) for x in (left['min'], left['max']) for y in (right['min'], right['max'])]
            q['min'], q['max'] = min(products), max(products)
            if any(math.isnan(x) for x in products):
                q['min'], q['max'] = -math.inf, math.inf
            grid = (left['grid'] or 0) * (right['grid'] or 0)
            q['grid'] = min(grid, 2 ** 127) if left['grid'] is not None and right['grid'] is not None and grid >= 2 ** -149 and left['size'] * right['size'] <= 16777216 * grid else None
        elif kind == 'boolean':
            q.update(min=H.f32(H.f32(left['min'] + 8388609) - 8388609),
                     max=H.f32(H.f32(left['max'] + 8388609) - 8388609), grid=None)
            if left['min'] >= 0 and left['max'] <= 1:
                q.update(min=0, max=1, grid=1)
        # 행마다 식별자를 주어 Handwired의 자동 중복 제거도 막는다. JS와 wire 번호가 같다.
        w = circuit.덧붙이기(kind, terms, bias, gate, gate_bias, 반올림유지=True,
                          매크로=('hwblocks', len(circuit.연산들)))
        while len(facts) <= w:
            facts.append(None)
        facts[w] = q
        # 새 행이 읽히기 전에 JS와 같은 추론 결과를 선언한다.
        # 일반 boolean의 Handwired 기본 범위 0..1은 임의 점수에는 적용하지 않는다.
        circuit.범위들[w] = (-math.inf, math.inf)
        circuit.격자들[w] = None
        circuit.범위선언(w, q['min'], q['max'])
        if q['grid'] is not None:
            circuit.격자선언(w, min(q['grid'], 2 ** 127), 기존읽기허용=True)
        return w

    finite = set()

    def affine(terms=(), bias=0, optimize=False):
        return emit('affine', terms, bias, optimize=optimize)

    def relu(terms, bias=0):
        return emit('reglu', (), 1, terms, bias)

    def bit(w):
        q = facts[w]
        return q['min'] >= 0 and q['max'] <= 1 and q['grid'] is not None and q['grid'] >= 1

    def positive(diff, sign):
        bound = max(abs(facts[diff]['min']), abs(facts[diff]['max']))
        x, exponent, gain, first = diff, max(0, math.ceil(math.log2(bound or 1))) if math.isfinite(bound) else 128, 0, True
        while first or exponent > 0 or gain < 149:
            next_exponent = max(0, exponent - 24)
            power = min(127, 24 + next_exponent - exponent, 149 - gain)
            scale, limit = 2.0 ** power, 2.0 ** next_exponent
            terms = [(x, scale * (sign if first else 1))]
            above = relu(terms, -limit)
            pos = relu(terms) if first else None
            x = affine([(pos if first else x, 1 if first else scale), (above, -1)])
            exponent, gain, first = next_exponent, gain + power, False
        return x

    def get(ident):
        if ident in wires:
            return wires[ident]
        if ident in visiting:
            raise ValueError('같은 틱 안의 순환 연결: ' + ident)
        visiting.add(ident)
        p = parts[ident]
        op = p['op']
        if op == 'constant':
            w = affine(bias=p['value'])
        elif op in ('affine', 'reglu'):
            terms = [(get(i), H.f32(k)) for i, k in p['terms']]
            gate = [(get(i), H.f32(k)) for i, k in p.get('gate', [])]
            w = emit(op, terms, p.get('bias', 0), gate, p.get('gateBias', 0), optimize=op == 'affine')
        elif op == 'boolean':
            a = get(p['value'])
            w = affine([(a, 1)]) if bit(a) else emit('boolean', [(a, 1)])
        elif op == 'multiply':
            a, b = get(p['a']), get(p['b'])
            pos = emit('reglu', [(a, 1)], 0, [(b, 1)])
            neg = emit('reglu', [(a, 1)], 0, [(b, -1)])
            w = affine([(pos, 1), (neg, -1)])
        elif op == 'select':
            condition, yes, no = get(p['condition']), get(p['yes']), get(p['no'])
            a = emit('reglu', [(yes, 1)], 0, [(condition, 1)])
            b = emit('reglu', [(no, 1)], 0, [(condition, -1)], 1)
            w = affine([(a, 1), (b, 1)])
            if bit(condition) and all(math.isfinite(facts[v][k]) for v in (yes, no) for k in ('min', 'max')):
                def branch(ident, value, truth):
                    q = facts[value].copy()
                    test = parts[p['condition']]
                    if test['op'] == 'compare' and 'epsilon' not in test and test['a'] == ident and parts[test['b']]['op'] == 'constant':
                        k, step = H.f32(parts[test['b']]['value']), q['grid']
                        if test['relation'] == '>=':
                            if truth:
                                q['min'] = max(q['min'], k)
                            else:
                                q['max'] = min(q['max'], k - step if step and k % step == 0 else k)
                        elif test['relation'] == '>':
                            if truth:
                                q['min'] = max(q['min'], k + step if step and k % step == 0 else k)
                            else:
                                q['max'] = min(q['max'], k)
                        elif truth:
                            q['min'], q['max'] = max(q['min'], k), min(q['max'], k)
                    return q
                qa, qb = branch(p['yes'], yes, True), branch(p['no'], no, False)
                facts[w] = dict(min=min(qa['min'], qb['min']), max=max(qa['max'], qb['max']),
                                grid=min(qa['grid'], qb['grid']) if qa['grid'] is not None and qb['grid'] is not None else None,
                                constant=facts[w]['constant'])
                circuit.범위선언(w, facts[w]['min'], facts[w]['max'], 기존읽기허용=True)
                if facts[w]['grid'] is not None:
                    circuit.격자선언(w, facts[w]['grid'], 기존읽기허용=True)
        elif op == 'compare':
            diff = affine([(get(p['a']), 1), (get(p['b']), -1)])
            finite.add(diff)
            q = facts[diff]
            scale = 1 / q['grid'] if q['grid'] is not None else math.inf
            short = math.isfinite(scale) and scale <= 2 ** 127 and max(abs(q['min']), abs(q['max'])) <= 16777216 * (q['grid'] or 0)

            epsilon = H.f32(p['epsilon']) if 'epsilon' in p else None
            if epsilon is not None and not (math.isfinite(epsilon) and epsilon > 0 and math.isfinite(H.f32(1 / epsilon))):
                raise ValueError('허용 폭 e는 역수가 유한한 f32 양수여야 합니다.')
            if p['relation'] not in ('>', '>=', '=='):
                raise ValueError('지원하지 않는 비교입니다.')
            if not short and epsilon is not None:
                gain = H.f32(1 / epsilon)
                if not math.isfinite(H.f32(max(abs(q['min']), abs(q['max'])) * gain)):
                    raise ValueError('허용 폭에 비해 비교 범위가 너무 큽니다.')
                def clipped(sign):
                    return relu([(relu([(diff, sign * gain)]), -1)], 1)
                terms = [(clipped(1), -1)] if p['relation'] == '>' else [(clipped(-1), 1)]
                if p['relation'] == '==':
                    terms.append((clipped(1), 1))
                w = emit('boolean', terms, 1 if p['relation'] == '>' else -1 if p['relation'] == '==' else 0)
            elif short:
                def pair(sign):
                    return [(relu([(diff, sign * scale)]), 1), (relu([(diff, sign * scale)], -1), -1)]
                if p['relation'] == '>':
                    terms = pair(1)
                else:
                    terms = [(w, -k) for w, k in pair(-1)]
                    if p['relation'] == '==':
                        terms += [(w, -k) for w, k in pair(1)]
                    elif p['relation'] != '>=':
                        raise ValueError('지원하지 않는 비교입니다.')
                w = affine(terms, 0 if p['relation'] == '>' else 1)
            else:
                if p['relation'] == '>':
                    score = positive(diff, 1)
                else:
                    terms = [(positive(diff, -1), -1)]
                    if p['relation'] == '==':
                        terms.append((positive(diff, 1), -1))
                    elif p['relation'] != '>=':
                        raise ValueError('지원하지 않는 비교입니다.')
                    score = affine(terms, 1)
                w = emit('boolean', [(score, 1)])
            facts[w] = dict(min=0, max=1, grid=1, constant=None)
            circuit.범위선언(w, 0, 1, 기존읽기허용=True)
            circuit.격자선언(w, 1, 기존읽기허용=True)
        elif op == 'index':
            index = get(p['index'])
            candidates = [get(i) for i in p['candidates']]
            w = circuit.표읽기(index, candidates)
            while len(facts) <= w:
                facts.append(None)
            facts[w] = dict(min=min(facts[v]['min'] for v in candidates), max=max(facts[v]['max'] for v in candidates),
                            grid=min(facts[v]['grid'] for v in candidates) if all(facts[v]['grid'] is not None for v in candidates) else None,
                            constant=None)
        else:
            raise ValueError('모르는 연산: ' + op)
        if p.get('rangeOperation'):
            r = p['rangeOperation']
            qa, qb = facts[get(r['a'])], facts[get(r['b'])]
            fn = max if r['maximum'] else min
            facts[w] = dict(facts[w], min=fn(qa['min'], qb['min']), max=fn(qa['max'], qb['max']))
        if p.get('bitInputs'):
            if not all(bit(get(i)) for i in p['bitInputs']):
                raise ValueError('그리고, 또는, 아니다에는 0/1 정수 입력이나 비교 결과를 연결하세요.')
            facts[w] = dict(min=0, max=1, grid=1, constant=facts[w]['constant'])
            circuit.범위선언(w, 0, 1, 기존읽기허용=True)
            circuit.격자선언(w, 1, 기존읽기허용=True)
        wires[ident] = w
        visiting.remove(ident)
        return w

    for ident in parts:
        get(ident)
    rejected = set()
    for cell in data['cells']:
        if cell['policy'] == 3 and cell['id'] not in disabled:
            q = facts[get(cell['next'])]
            if q['min'] < H.f32(cell.get('min', -MAX)) or q['max'] > H.f32(cell.get('max', MAX)) or (cell.get('grid') is not None and not (q['grid'] is not None and q['grid'] >= cell['grid'])):
                rejected.add(cell['id'])
    if rejected:
        return build(original, disabled | rejected)
    for cell in data['cells']:
        if cell['policy'] == 3:
            table.다음(wires[cell['id']], get(cell['next']))
    made = table.마침()
    base_check = made['검사기']
    def check(state):
        base_check(state)
        for group in data.get('onehot', []):
            values = [float(state[wires[i]]) for i in group['members']]
            if any(v not in (0, 1) for v in values) or sum(values) != 1:
                raise ValueError('방향 입력은 정확히 하나만 1이어야 합니다: ' + group['name'])
    made['검사기'] = check
    check(made['초기원천'])
    made['출력'] = {o['name']: get(o['value']) for o in data['outputs']}
    return made


def hex32(value):
    return '0x' + struct.pack('>f', float(value)).hex()


def network(made):
    def terms(items):
        return [[int(w), hex32(k)] for w, k in items]
    c = made['회로']
    return dict(ops=[dict(kind=o.종류, terms=terms(o.왼항), bias=hex32(o.왼편향),
                          gate=terms(o.문항), gateBias=hex32(o.문편향),
                          candidates=list(o.읽기.표.후보) if o.종류 == 'index' else []) for o in c.연산들],
                next=list(made['다음원천']), outputs=made['출력'])


def compare(data, node_result, made):
    ticks = node_result['ticks']
    if len(ticks) != len(data['inputs']):
        raise ValueError('대조 틱 수가 다릅니다.')
    state = made['초기원천'].copy()
    inputs = [(i, c) for i, c in enumerate(data['cells']) if c['policy'] == 1]
    mismatches = 0
    for t, values in enumerate(data['inputs']):
        if isinstance(values, list) and len(values) != len(inputs):
            raise ValueError('입력 목록 길이가 다릅니다.')
        for j, (i, cell) in enumerate(inputs):
            if isinstance(values, list):
                state[i] = np.float32(values[j])
            elif cell['name'] in values:
                state[i] = np.float32(values[cell['name']])
        made['검사기'](state)
        evaluated = H.기준평가(made['회로'], state)
        next_state = evaluated[made['다음원천']].copy()
        made['검사기'](next_state)
        expected = {
            'cells': {c['name']: state[i] for i, c in enumerate(data['cells'])},
            'nextCells': {c['name']: next_state[i] for i, c in enumerate(data['cells'])},
            'outputs': {name: evaluated[w] for name, w in made['출력'].items()},
        }
        result = ticks[t]
        mismatches += int(result.get('tick') != t + 1)
        for group, entries in expected.items():
            actual_bits = result.get('bits', {}).get(group, {})
            actual_values = result.get(group, {})
            mismatches += len(set(actual_bits) ^ set(entries))
            mismatches += len(set(actual_values) ^ set(entries))
            for name, value in entries.items():
                bits = hex32(value)
                if actual_bits.get(name) != bits:
                    mismatches += 1
                    if mismatches <= 5:
                        print(f'틱 {t + 1} {group}.{name}: JS={actual_bits.get(name)} Python={bits}', file=sys.stderr)
                numeric = actual_values.get(name)
                if math.isfinite(float(value)):
                    # JSON 숫자는 -0을 잃는다. 부호까지의 판정은 bits에서 한다.
                    if not isinstance(numeric, (int, float)) or float(numeric) != float(value):
                        mismatches += 1
                elif numeric is not None:
                    mismatches += 1
        state = next_state
    return mismatches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('circuit')
    parser.add_argument('node_result')
    parser.add_argument('--export', metavar='FILE')
    parser.add_argument('--check-network', action='store_true', help='JS와 부품 및 wire 목록도 대조')
    args = parser.parse_args()
    data = json.loads(Path(args.circuit).read_text())
    result = json.loads(Path(args.node_result).read_text())
    made = build(data)
    count = compare(data, result, made)
    if args.check_network and result.get('network') != network(made):
        print('JS/Python 부품 목록이 다릅니다.', file=sys.stderr)
        count += 1
    print(f'어긋남 {count}')
    if count == 0 and args.export:
        Path(args.export).parent.mkdir(parents=True, exist_ok=True)
        H.회로내보내기(made, args.export)
        print(f'내보내기 {args.export}')
    return 0 if count == 0 else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, KeyError, OSError, TypeError) as error:
        print(f'대조 실패: {error}', file=sys.stderr)
        sys.exit(2)
