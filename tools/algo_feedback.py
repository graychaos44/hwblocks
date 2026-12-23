#!/usr/bin/env python3
"""신경망툴 실행 기록 -> 알고리즘툴 문제 꼴(jsonl) 되돌려 보내기 + 그 기록 위에서 같은 모양 카드 줄 세우기. numpy 필요(HW_PYTHON).

입력: runkit `--log-objects 경로.jsonl` 로 남는 파일(한 줄 = 한 틱 {ep, t, objects:[{...}]}). py/hwblocks_runkit.py ObjectLog 형식.
  물체 하나는 dict 이고 라벨 칸(참값)이 있어야 한다(기본 칸 이름 label, --label-key 로 바꿈; 값 1/true = 진짜). 라벨 칸이 하나도 없으면 오류로 멈춘다(정답 없는 기록은 문제가 못 된다).
  --match 칸=값(여러 번 가능) 이면 그 조건에 맞는 물체만 본다(예: --match kind=fireball).

명령:
  convert --objects 기록.jsonl --shape persist|track_life|motion_filter --out 문제.jsonl [--label-key label] [--id-key id] [--match k=v] [--box-keys x,y,w,h] [--source 이름]
      persist    판(ep) 하나 = 한 줄 {hwblocks_algo_feedback:1, shape:'persist', problem:'object_boxes', ep, frames:[틱마다 [[x1,y1,x2,y2]...]], truth:[틱마다 [0/1 ...] = 그 상자가 진짜 물체인가(라벨 칸)], ticks, source}
                 (알고리즘툴 persist 규약과 같은 상자 꼴. 상자 칸이 x,y,w,h 면 x2=x+w, y2=y+h 로 바꿈; --box-format xyxy 면 그대로)
      track_life 판 하나 = 한 줄 {shape:'track_life', problem:'object_ids', ep, frames:[틱마다 [[x1,y1,x2,y2]...]], truth_ids:[틱마다 [id...]], ticks}   (id 칸 필수. rank 로 카드 줄 세우기 가능)
      motion_filter 판 하나 = 한 줄 {shape:'motion_filter', problem:'moving_boxes', ep, frames:[틱마다 상자], truth:[틱마다 0/1 = 라벨 칸], shifts:[틱마다 [가로,세로] = 직전 틱 -> 이번 틱 플레이어가 세계에서 움직인 px], ticks}
                 (플레이어 이동은 물체 dict 의 칸 sx,sy 에서 읽음, --shift-keys 로 바꿈. 칸이 없으면 오류)
  rank --shape motion_filter --data 문제.jsonl [--window 8] [--keys ..]   알고리즘툴 motion_filter 카드(상자 열 + 플레이어 이동 -> 움직이는 물체 bool)를 F1 로 줄 세움. 기준선: _all_moving, _raw_diff_2px(이동 보정 없음)
  rank --shape persist --data 문제.jsonl [--out 표.json] [--keys 키,키] [--window 8] [--max-ticks 20000]
      그 기록 위에서 알고리즘툴의 persist 카드를 모두(또는 --keys) 돌려 줄을 세운다. 틱마다 최근 window 틱의 상자 열을 카드에 주고 마지막 틱 상자별 "진짜인가" 를 정답(라벨)과 맞춘다.
      점수 = 상자 단위 F1(정밀도·재현율도 같이), 시간 = 틱당 마이크로초. 기준선 둘이 같이 나온다: _all_real(전부 진짜 = 거르기 없음), _iou_prev(바로 앞 틱 상자와 IoU 0.3 이상 겹치면 진짜).
      카드가 오류를 내면 그 줄에 오류로 적고 순위에서 뺀다(조용히 넘기지 않는다). 틱이 max-ticks 를 넘으면 고르게 건너뛰며 셈(보고에 적음).
  rank --shape track_life --data 문제.jsonl [--out 표.json] [--keys 키,키] [--max-ticks 20000]
      track_life 카드(알고리즘툴 규약 fn(이전 트랙, 이번 상자, 상태) -> (트랙, 사건))를 판 순서대로 틱마다 돌려, 상자마다 받은 번호를 정답 번호(truth_ids)와 맞춘다.
      점수 = IDF1(번호 일치), 같이 나오는 것: 번호 바뀜 횟수(idsw/1000 매칭), 번호 조각수(frag), 사건 수, 틱당 마이크로초. 기준선 둘: _new_id_each_tick(추적 없음), _nearest_center(가까운 중심 탐욕).
      틱이 이어져야 하므로 건너뛰지 않고 판 단위로 max-ticks 까지만 쓴다. 정답 번호가 없는 상자(None)는 정답 쪽 집계에서 뺀다(--match 로 진짜 물체만 문제로 만들면 됨).
쓰는 법 예: runkit 실행기에 --log-objects /tmp/obj.jsonl 를 주고 한 판 돌린 뒤
      tools/algo_feedback.py convert --objects /tmp/obj.jsonl --shape persist --out /tmp/persist.jsonl --match kind=fireball
      tools/algo_feedback.py rank --shape persist --data /tmp/persist.jsonl
"""
import argparse, json, os, sys, time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py'))
import hwblocks_algo as A  # noqa: E402

MAGIC = 'hwblocks_algo_feedback'


def truthy(v):
    if isinstance(v, str):
        return v.strip().lower() in ('1', 'true', 'yes', 'real')
    return bool(v)


def parse_match(items):
    out = []
    for m in items or []:
        k, sep, v = m.partition('=')
        if not sep or not k:
            raise SystemExit('오류: --match 는 칸=값 꼴이어야 합니다 (받은 %r)' % m)
        out.append((k, v))
    return out


def matches(o, conds):
    return all(str(o.get(k)) == v for k, v in conds)


def read_objects(path):
    if not os.path.isfile(path):
        raise SystemExit('오류: 물체 기록 파일이 없습니다: %s' % path)
    eps, order, seeds, last_t = {}, [], {}, {}
    with open(path, encoding='utf8') as f:
        for i, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                r = json.loads(line)
                ep, t, objs = r['ep'], r['t'], r['objects']
            except (ValueError, KeyError, TypeError):
                raise SystemExit('오류: %s %d 번째 줄이 물체 기록 꼴({ep,t,objects})이 아닙니다' % (path, i))
            if ep not in eps:
                eps[ep] = []; order.append(ep); seeds[ep] = None
            sd = r.get('seed')
            if sd is not None:
                if seeds[ep] is not None and seeds[ep] != sd:
                    raise SystemExit('오류: %s %d 번째 줄: 판 번호 %r 가 서로 다른 시드(%r, %r)로 겹칩니다. 여러 프로세스 기록을 이어 붙였다면 실행 때 --ep-start 로 판 번호를 나누세요(조용히 합치지 않습니다)' % (path, i, ep, seeds[ep], sd))
                seeds[ep] = sd
            if ep in last_t and t <= last_t[ep]:
                raise SystemExit('오류: %s %d 번째 줄: 판 번호 %r 의 틱 %r 이 되돌아가거나 되풀이됩니다(직전 %r). 서로 다른 실행의 같은 판 번호가 겹친 것입니다. 실행 때 --ep-start 로 판 번호를 나누세요(조용히 합치지 않습니다)' % (path, i, ep, t, last_t[ep]))
            last_t[ep] = t
            eps[ep].append((t, objs))
    if not order:
        raise SystemExit('오류: 물체 기록이 비어 있습니다: %s' % path)
    read_objects.seeds = seeds
    return {ep: sorted(eps[ep], key=lambda r: r[0]) for ep in order}, order


def convert(a):
    eps, order = read_objects(a.objects)
    ep_seed = read_objects.seeds
    conds = parse_match(a.match)
    src = a.source or os.path.basename(a.objects)
    rows = []
    bk = [k.strip() for k in a.box_keys.split(',')]
    if len(bk) != 4:
        raise SystemExit('오류: --box-keys 는 칸 이름 4개여야 합니다')

    def box_of(o):
        if any(k not in o for k in bk):
            raise SystemExit("오류: 물체에 상자 칸 %s 이 없습니다(%s) - --box-keys 로 알려 주세요" % (bk, json.dumps(o, ensure_ascii=False)[:120]))
        x, y, p, q = (float(o[k]) for k in bk)
        return [x, y, x + p, y + q] if a.box_format == 'xywh' else [x, y, p, q]

    no_id = n_boxes = 0
    if a.shape == 'persist':
        seen_label = any(a.label_key in o for ep in order for _, objs in eps[ep] for o in objs if isinstance(o, dict) and matches(o, conds))
        if not seen_label:
            raise SystemExit("오류: 맞는 물체에 라벨 칸 '%s' 이 하나도 없습니다(--label-key 로 칸 이름을 알려 주세요). 정답 없는 기록은 문제로 못 만듭니다" % a.label_key)
        for ep in order:
            frames, truth, ticks = [], [], []
            for t, objs in eps[ep]:
                ms = [o for o in objs if isinstance(o, dict) and matches(o, conds)]
                frames.append([box_of(o) for o in ms]); truth.append([1 if truthy(o.get(a.label_key)) else 0 for o in ms]); ticks.append(t)
            rows.append({MAGIC: 1, 'shape': 'persist', 'problem': 'object_boxes', 'ep': ep, 'frames': frames, 'truth': truth, 'ticks': ticks, 'source': src, 'match': a.match or [], 'label_key': a.label_key})
            if ep_seed.get(ep) is not None:
                rows[-1]['seed'] = ep_seed[ep]
    elif a.shape == 'motion_filter':
        sk = [k.strip() for k in a.shift_keys.split(',')]
        if len(sk) != 2:
            raise SystemExit('오류: --shift-keys 는 칸 이름 2개(가로,세로)여야 합니다')
        seen_label = any(a.label_key in o for ep in order for _, objs in eps[ep] for o in objs if isinstance(o, dict) and matches(o, conds))
        seen_shift = any(sk[0] in o for ep in order for _, objs in eps[ep] for o in objs if isinstance(o, dict) and matches(o, conds))
        if not seen_label:
            raise SystemExit("오류: 맞는 물체에 라벨 칸 '%s' 이 하나도 없습니다(--label-key). 정답 없는 기록은 문제로 못 만듭니다" % a.label_key)
        if not seen_shift:
            raise SystemExit("오류: 물체에 플레이어 이동 칸 '%s' 이 하나도 없습니다(--shift-keys). motion_filter 는 한 틱에 플레이어가 세계에서 움직인 px 가 있어야 풉니다(직전 틱 -> 이번 틱)" % sk[0])
        for ep in order:
            frames, truth, shifts, ticks = [], [], [], []
            for t, objs in eps[ep]:
                ms = [o for o in objs if isinstance(o, dict) and matches(o, conds)]
                frames.append([box_of(o) for o in ms]); truth.append([1 if truthy(o.get(a.label_key)) else 0 for o in ms]); ticks.append(t)
                sh = [0.0, 0.0]
                for o in ms:
                    if sk[0] in o and sk[1] in o:
                        sh = [float(o[sk[0]]), float(o[sk[1]])]; break
                shifts.append(sh)
            rows.append({MAGIC: 1, 'shape': 'motion_filter', 'problem': 'moving_boxes', 'ep': ep, 'frames': frames, 'truth': truth, 'shifts': shifts, 'ticks': ticks, 'source': src, 'match': a.match or [], 'label_key': a.label_key, 'shift_keys': sk})
            if ep_seed.get(ep) is not None:
                rows[-1]['seed'] = ep_seed[ep]
    elif a.shape == 'track_life':
        any_id = False
        for ep in order:
            frames, tids, ticks = [], [], []
            for t, objs in eps[ep]:
                bs, ids = [], []
                for o in objs:
                    if not isinstance(o, dict) or not matches(o, conds):
                        continue
                    bs.append(box_of(o))
                    n_boxes += 1
                    if o.get(a.id_key) is not None:
                        any_id = True; ids.append(o[a.id_key])
                    else:
                        ids.append(None); no_id += 1
                frames.append(bs); tids.append(ids); ticks.append(t)
            rows.append({MAGIC: 1, 'shape': 'track_life', 'problem': 'object_ids', 'ep': ep, 'frames': frames, 'truth_ids': tids, 'ticks': ticks, 'source': src, 'match': a.match or [], 'id_key': a.id_key})
            if ep_seed.get(ep) is not None:
                rows[-1]['seed'] = ep_seed[ep]
        if not any_id:
            raise SystemExit("오류: 맞는 물체에 아이디 칸 '%s' 이 하나도 없습니다(--id-key). 정답(같은 물체 번호)이 없으면 track_life 문제가 못 됩니다" % a.id_key)
        if no_id:
            print('경고: 번호(%s 칸)가 없는 상자 %d개 / 전체 %d개(%.1f%%) - 번호 없는 상자는 정답 쪽 집계에서 빠집니다(--match 로 번호 있는 물체만 고르면 사라짐)' % (a.id_key, no_id, n_boxes, 100.0 * no_id / n_boxes), file=sys.stderr)
    else:
        raise SystemExit('오류: --shape 는 persist, track_life, motion_filter 입니다(받은 %r)' % a.shape)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    tmp = a.out + '.tmp'
    with open(tmp, 'w', encoding='utf8') as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    os.replace(tmp, a.out)
    n_ticks = sum(len(r['ticks']) for r in rows)
    res = {'out': a.out, 'shape': a.shape, 'rows': len(rows), 'ticks': n_ticks}
    if a.shape == 'track_life':
        res['no_id_boxes'] = no_id; res['boxes'] = n_boxes
    print(json.dumps(res, ensure_ascii=False))
    return 0


# ------------------------------------------------------------------ 줄 세우기
def read_problems(path, shape):
    if not os.path.isfile(path):
        raise SystemExit('오류: 문제 파일이 없습니다: %s' % path)
    rows = []
    for i, line in enumerate(open(path, encoding='utf8'), 1):
        line = line.strip()
        if not line:
            continue
        r = json.loads(line)
        if r.get(MAGIC) != 1:
            raise SystemExit('오류: %s %d 번째 줄이 되돌려 보내기 꼴(%s)이 아닙니다' % (path, i, MAGIC))
        if r.get('shape') == shape:
            rows.append(r)
    if not rows:
        raise SystemExit('오류: %s 에 모양 %s 문제가 없습니다' % (path, shape))
    return rows


def _iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy; u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def score_persist(fn, rows, window, max_ticks):
    """fn(최근 틱 상자 열: list[ndarray[N,4]]) -> 마지막 틱 상자별 bool. 상자 단위 tp/fp/fn/tn 합, 걸린 시간."""
    import numpy as np
    total = sum(len(r['frames']) for r in rows)
    stride = max(1, -(-total // max_ticks))
    tp = fp = fn_ = tn = ticks = boxes = 0
    t0 = time.perf_counter(); idx = 0
    for r in rows:
        fr = [np.asarray(f, float).reshape(-1, 4) for f in r['frames']]
        for t in range(len(fr)):
            idx += 1
            if idx % stride or len(fr[t]) == 0:
                continue
            out = np.asarray(fn(fr[max(0, t - window + 1):t + 1]))
            if out.shape != (len(fr[t]),):
                raise ValueError('결과 모양 %s != 상자 수 (%d,)' % (out.shape, len(fr[t])))
            for o, tr in zip(out.astype(bool), r['truth'][t]):
                if o and tr: tp += 1
                elif o: fp += 1
                elif tr: fn_ += 1
                else: tn += 1
            ticks += 1; boxes += len(fr[t])
    dt = time.perf_counter() - t0
    pr = tp / (tp + fp) if tp + fp else None
    rc = tp / (tp + fn_) if tp + fn_ else None
    f1 = 2 * tp / (2 * tp + fp + fn_) if 2 * tp + fp + fn_ else None
    return {'f1': None if f1 is None else round(f1, 4), 'precision': None if pr is None else round(pr, 4), 'recall': None if rc is None else round(rc, 4),
            'false_boxes': fp, 'missed_boxes': fn_, 'us_per_tick': round(1e6 * dt / max(1, ticks), 2), 'ticks_scored': ticks, 'boxes': boxes, 'stride': stride}


def _center(b):
    return ((b[0] + b[2]) * 0.5, (b[1] + b[3]) * 0.5)


def _base_new_id(prev_tracks, curr_boxes, state):
    """기준선: 틱마다 모든 상자에 새 번호(추적 없음). 아이디 일치(IDF1)가 0 에 가까워야 정상."""
    import numpy as np
    curr = np.asarray(curr_boxes, float).reshape(-1, 4); nid = int(state.get('next_id', 0))
    tr = [{'id': nid + i, 'box': curr[i].copy(), 'miss': 0, 'age': 1, 'status': 'alive'} for i in range(len(curr))]
    state['next_id'] = nid + len(curr)
    return tr, []


def _base_nearest(prev_tracks, curr_boxes, state, gate=20.0, max_miss=2):
    """기준선: 가장 가까운 중심끼리 탐욕 이어 붙임(거리 gate 픽셀 이하), max_miss 틱 놓치면 지움."""
    import numpy as np
    curr = np.asarray(curr_boxes, float).reshape(-1, 4); nid = int(state.get('next_id', 0))
    tracks = [dict(t) for t in prev_tracks]
    pairs = []
    for i, t in enumerate(tracks):
        ct = _center(t['box'])
        for j, b in enumerate(curr):
            cb = _center(b); d = ((ct[0] - cb[0]) ** 2 + (ct[1] - cb[1]) ** 2) ** 0.5
            if d <= gate:
                pairs.append((d, i, j))
    pairs.sort(); ut, uc = set(), set()
    for d, i, j in pairs:
        if i in ut or j in uc:
            continue
        ut.add(i); uc.add(j); tracks[i]['box'] = curr[j].copy(); tracks[i]['miss'] = 0; tracks[i]['age'] += 1
    keep = []
    for i, t in enumerate(tracks):
        if i not in ut:
            t['miss'] += 1
            if t['miss'] > max_miss:
                continue
        keep.append(t)
    for j in range(len(curr)):
        if j not in uc:
            keep.append({'id': nid, 'box': curr[j].copy(), 'miss': 0, 'age': 1, 'status': 'alive'}); nid += 1
    state['next_id'] = nid
    return keep, []


def score_track_life(fn, rows, max_ticks):
    """fn(prev_tracks, curr_boxes[M,4], state) -> (tracks, events)  (알고리즘툴 track_life 규약). 틱은 이어져야 하므로 건너뛰지 않고 판 단위로 max_ticks 까지만 쓴다.
    상자마다 "이번 틱에 보인 트랙(miss==0)의 번호" 를 받고, 정답 번호(truth_ids)와 짝 수를 센다. 점수 IDF1 = 2*IDTP/(2*IDTP+IDFP+IDFN)
    (번호끼리 일대일 짝은 겹친 틱 수가 큰 순으로 탐욕). idsw = 한 정답 물체가 보는 번호가 바뀐 횟수, frag = 정답 물체당 서로 다른 번호 수 평균."""
    import numpy as np
    from collections import defaultdict
    co = defaultdict(int); pred_tot = defaultdict(int); true_tot = defaultdict(int)
    seq = defaultdict(list); ticks = boxes = n_events = rows_used = 0
    t0 = time.perf_counter()
    for r in rows:
        if ticks >= max_ticks:
            break
        rows_used += 1
        tracks, state = [], {}
        for t, bs in enumerate(r['frames']):
            b = np.asarray(bs, float).reshape(-1, 4)
            tracks, events = fn(tracks, b, state)
            n_events += len(events)
            ticks += 1; boxes += len(b)
            if len(b) == 0:
                continue
            ids = [None] * len(b)
            for tr in tracks:
                if int(tr.get('miss', 0)) != 0:
                    continue
                tb = np.asarray(tr['box'], float)
                for j in range(len(b)):
                    if ids[j] is None and np.allclose(tb, b[j]):
                        ids[j] = tr['id']; break
            for j, tid in enumerate(r['truth_ids'][t]):
                pid = ids[j]
                if pid is not None:
                    pred_tot[(r['ep'], pid)] += 1
                if tid is not None:
                    true_tot[(r['ep'], tid)] += 1
                    if pid is not None:
                        co[((r['ep'], pid), (r['ep'], tid))] += 1
                        seq[(r['ep'], tid)].append(pid)
    dt = time.perf_counter() - t0
    used_p, used_t, idtp = set(), set(), 0
    for (p_, t_), c in sorted(co.items(), key=lambda kv: -kv[1]):
        if p_ in used_p or t_ in used_t:
            continue
        used_p.add(p_); used_t.add(t_); idtp += c
    idfp = sum(pred_tot.values()) - idtp; idfn = sum(true_tot.values()) - idtp
    idf1 = 2 * idtp / (2 * idtp + idfp + idfn) if (2 * idtp + idfp + idfn and true_tot) else None      # 정답 번호가 없으면 0점이 아니라 점수 없음
    idsw = sum(1 for v in seq.values() for a_, b_ in zip(v, v[1:]) if a_ != b_)
    matched = sum(len(v) for v in seq.values())
    frag = (sum(len(set(v)) for v in seq.values()) / len(seq)) if seq else None
    return {'f1': None if idf1 is None else round(idf1, 4), 'idf1': None if idf1 is None else round(idf1, 4), 'idsw': idsw,
            'idsw_per_1000': round(1000.0 * idsw / matched, 2) if matched else None, 'frag': None if frag is None else round(frag, 3),
            'events': n_events, 'us_per_tick': round(1e6 * dt / max(1, ticks), 2), 'ticks_scored': ticks, 'boxes': boxes, 'rows_used': rows_used,
            'true_objects': len(true_tot)}


def rank_track_life(a):
    rows = read_problems(a.data, 'track_life')
    table = []

    def add(key, fn, note=''):
        try:
            res = score_track_life(fn, rows, a.max_ticks); res.update({'key': key, 'error': None, 'note': note})
        except Exception as e:     # 카드 하나의 오류는 그 줄에 적고 계속한다(순위에서만 뺀다)
            res = {'key': key, 'error': '%s: %s' % (type(e).__name__, e), 'f1': None, 'note': note}
        table.append(res)

    add('_new_id_each_tick', _base_new_id, '추적 없음(틱마다 새 번호)')
    add('_nearest_center', _base_nearest, '가장 가까운 중심 탐욕(20px, 2틱 놓침 허용)')
    lib = A.AlgoLib()
    keys = [k.strip() for k in a.keys.split(',')] if a.keys else [c['key'] for c in lib.find(shape='track_life')]
    if not keys:
        raise SystemExit('오류: 알고리즘툴에 track_life 모양 카드가 없습니다(%s)' % lib.source)
    for k in keys:
        card = lib.get(k, shape='track_life')
        add(k, lambda tr, b, st, c=card: c(tr, b, st), '알고리즘툴 카드')
    ok_ = sorted([t for t in table if t.get('f1') is not None], key=lambda t: (-t['f1'], t['key']))
    bad = [t for t in table if t.get('f1') is None]
    print('데이터 %s: 판 %d, 정답 물체 %d, 틱 %d(판 단위로 %d 틱까지만, 틱 건너뛰기 없음)' % (a.data, len(rows), (ok_ or bad)[0].get('true_objects', 0), sum(len(r['frames']) for r in rows), a.max_ticks))
    print('%-3s %-26s %6s %8s %6s %7s %9s' % ('순', '키', 'IDF1', 'idsw/1000', 'frag', '사건', 'us/틱'))
    for i, t in enumerate(ok_, 1):
        print('%-3d %-26s %6.3f %8s %6s %7d %9.2f %s' % (i, t['key'], t['idf1'], t['idsw_per_1000'], t['frag'], t['events'], t['us_per_tick'], '(기준선)' if t['key'].startswith('_') else ''))
    for t in bad:
        print('-   %-26s 오류/점수 없음: %s' % (t['key'], t.get('error') or 'IDF1 을 못 셈(정답 번호가 없음)'))
    if a.out:
        json.dump({'data': a.data, 'shape': 'track_life', 'rows': len(rows), 'ranked': ok_, 'failed': bad}, open(a.out, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    return 0


def score_motion(fn, rows, window, max_ticks):
    """fn(상자 열 list[ndarray[N,4]], 플레이어 이동 ndarray[T-1,2]) -> 마지막 틱 상자별 bool(움직이는 물체인가). 상자 단위 F1. 이어진 판 안에서 틱마다 최근 window 틱을 준다."""
    import numpy as np
    tp = fp = fn_ = tn = ticks = boxes = 0
    t0 = time.perf_counter(); used = 0
    for r in rows:
        if ticks >= max_ticks:
            break
        fr = [np.asarray(f, float).reshape(-1, 4) for f in r['frames']]; sh = np.asarray(r['shifts'], float).reshape(-1, 2)
        for t in range(len(fr)):
            if len(fr[t]) == 0:
                continue
            lo = max(0, t - window + 1)
            out = np.asarray(fn(fr[lo:t + 1], sh[lo + 1:t + 1]))
            if out.shape != (len(fr[t]),):
                raise ValueError('결과 모양 %s != 상자 수 (%d,)' % (out.shape, len(fr[t])))
            for o, tr in zip(out.astype(bool), r['truth'][t]):
                if o and tr: tp += 1
                elif o: fp += 1
                elif tr: fn_ += 1
                else: tn += 1
            ticks += 1; boxes += len(fr[t])
        used += 1
    dt = time.perf_counter() - t0
    pr = tp / (tp + fp) if tp + fp else None
    rc = tp / (tp + fn_) if tp + fn_ else None
    f1 = 2 * tp / (2 * tp + fp + fn_) if 2 * tp + fp + fn_ else None
    return {'f1': None if f1 is None else round(f1, 4), 'precision': None if pr is None else round(pr, 4), 'recall': None if rc is None else round(rc, 4),
            'false_boxes': fp, 'missed_boxes': fn_, 'us_per_tick': round(1e6 * dt / max(1, ticks), 2), 'ticks_scored': ticks, 'boxes': boxes, 'rows_used': used}


def rank_motion(a):
    import numpy as np
    rows = read_problems(a.data, 'motion_filter')
    table = []

    def add(key, fn, note=''):
        try:
            res = score_motion(fn, rows, a.window, a.max_ticks); res.update({'key': key, 'error': None, 'note': note})
        except Exception as e:
            res = {'key': key, 'error': '%s: %s' % (type(e).__name__, e), 'f1': None, 'note': note}
        table.append(res)

    def raw_diff(seq, shifts, thr=2.0):          # 기준선: 플레이어 이동 보정 없이 화면에서 직전 틱 가장 가까운 상자 중심이 thr px 넘게 움직였나
        last = seq[-1]
        if len(seq) < 2 or len(seq[-2]) == 0:
            return np.zeros(len(last), bool)
        c1 = np.column_stack([(last[:, 0] + last[:, 2]) / 2, (last[:, 1] + last[:, 3]) / 2]); p = seq[-2]
        c0 = np.column_stack([(p[:, 0] + p[:, 2]) / 2, (p[:, 1] + p[:, 3]) / 2])
        d = np.linalg.norm(c1[:, None, :] - c0[None, :, :], axis=2).min(axis=1)
        return d > thr

    add('_all_moving', lambda seq, sh: np.ones(len(seq[-1]), bool), '거르기 없음(전부 움직임)')
    add('_raw_diff_2px', raw_diff, '플레이어 이동 보정 없이 화면 차분 2px')
    lib = A.AlgoLib()
    keys = [k.strip() for k in a.keys.split(',')] if a.keys else [c['key'] for c in lib.find(shape='motion_filter')]
    if not keys:
        raise SystemExit('오류: 알고리즘툴에 motion_filter 모양 카드가 없습니다(%s)' % lib.source)
    for k in keys:
        card = lib.get(k, shape='motion_filter')
        add(k, lambda seq, sh, c=card: c(seq, sh), '알고리즘툴 카드')
    ok_ = sorted([t for t in table if t.get('f1') is not None], key=lambda t: (-t['f1'], t['key']))
    bad = [t for t in table if t.get('f1') is None]
    nb = sum(sum(sum(f) for f in r['truth']) for r in rows)
    print('데이터 %s: 판 %d, 진짜 상자 %d, 창 %d틱, 틱 %d 까지' % (a.data, len(rows), nb, a.window, a.max_ticks))
    print('%-3s %-26s %6s %6s %6s %8s %8s %9s' % ('순', '키', 'F1', '정밀', '재현', '헛상자', '놓친상자', 'us/틱'))
    for i, t in enumerate(ok_, 1):
        print('%-3d %-26s %6.3f %6s %6s %8d %8d %9.2f %s' % (i, t['key'], t['f1'], t['precision'], t['recall'], t['false_boxes'], t['missed_boxes'], t['us_per_tick'], '(기준선)' if t['key'].startswith('_') else ''))
    for t in bad:
        print('-   %-26s 오류/점수 없음: %s' % (t['key'], t.get('error') or 'F1 을 못 셈'))
    if a.out:
        json.dump({'data': a.data, 'shape': 'motion_filter', 'rows': len(rows), 'window': a.window, 'ranked': ok_, 'failed': bad}, open(a.out, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    return 0


def rank(a):
    if a.shape == 'motion_filter':
        return rank_motion(a)
    if a.shape == 'track_life':
        return rank_track_life(a)
    if a.shape != 'persist':
        raise SystemExit('오류: rank 는 persist, track_life, motion_filter 를 지원합니다(받은 %r)' % a.shape)
    rows = read_problems(a.data, 'persist')
    import numpy as np
    table = []

    def add(key, fn, note=''):
        try:
            res = score_persist(fn, rows, a.window, a.max_ticks); res.update({'key': key, 'error': None, 'note': note})
        except Exception as e:     # 카드 하나의 오류는 그 줄에 적고 계속한다(순위에서만 뺀다)
            res = {'key': key, 'error': '%s: %s' % (type(e).__name__, e), 'f1': None, 'note': note}
        table.append(res)

    add('_all_real', lambda seq: np.ones(len(seq[-1]), bool), '거르기 없음(전부 진짜)')
    add('_iou_prev', lambda seq: np.array([len(seq) > 1 and any(_iou(b, p) >= 0.3 for p in seq[-2]) for b in seq[-1]], bool), '앞 틱 상자와 IoU 0.3 이상')
    lib = A.AlgoLib()
    keys = [k.strip() for k in a.keys.split(',')] if a.keys else [c['key'] for c in lib.find(shape='persist')]
    if not keys:
        raise SystemExit('오류: 알고리즘툴에 persist 모양 카드가 없습니다(%s). 게임 카드 갈래가 합쳐진 뒤 다시 하세요' % lib.source)
    for k in keys:
        card = lib.get(k, shape='persist')
        add(k, lambda seq, c=card: A.call_with(c, seq), '알고리즘툴 카드')
    ok = sorted([t for t in table if t.get('f1') is not None], key=lambda t: (-t['f1'], t['key']))
    bad = [t for t in table if t.get('f1') is None]
    nb = sum(sum(sum(f) for f in r['truth']) for r in rows)
    print('데이터 %s: 판 %d, 상자 %d(진짜 %d), 창 %d틱, 틱 건너뛰기 %d' % (a.data, len(rows), sum(len(f) for r in rows for f in r['truth']), nb, a.window, (ok or bad)[0].get('stride', 1)))
    print('%-3s %-28s %6s %6s %6s %8s %8s %9s' % ('순', '키', 'F1', '정밀', '재현', '헛상자', '놓친상자', 'us/틱'))
    for i, t in enumerate(ok, 1):
        print('%-3d %-28s %6.3f %6s %6s %8d %8d %9.2f %s' % (i, t['key'], t['f1'], t['precision'], t['recall'], t['false_boxes'], t['missed_boxes'], t['us_per_tick'], '(기준선)' if t['key'].startswith('_') else ''))
    for t in bad:
        print('-   %-28s 오류/점수 없음: %s' % (t['key'], t.get('error') or 'F1 을 못 셈(진짜 상자도 없고 카드도 안 켬)'))
    if a.out:
        json.dump({'data': a.data, 'shape': 'persist', 'rows': len(rows), 'window': a.window, 'ranked': ok, 'failed': bad}, open(a.out, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest='cmd', required=True)
    c = sp.add_parser('convert'); c.add_argument('--objects', required=True); c.add_argument('--shape', required=True); c.add_argument('--out', required=True)
    c.add_argument('--label-key', default='label'); c.add_argument('--id-key', default='id'); c.add_argument('--match', action='append'); c.add_argument('--box-keys', default='x,y,w,h'); c.add_argument('--box-format', default='xywh', choices=['xywh', 'xyxy']); c.add_argument('--source'); c.add_argument('--shift-keys', default='sx,sy')
    r = sp.add_parser('rank'); r.add_argument('--shape', required=True); r.add_argument('--data', required=True); r.add_argument('--out'); r.add_argument('--keys'); r.add_argument('--window', type=int, default=8); r.add_argument('--max-ticks', type=int, default=20000)
    a = ap.parse_args(argv)
    try:
        return {'convert': convert, 'rank': rank}[a.cmd](a)
    except A.AlgoError as e:
        print('오류: %s' % e, file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
