#!/usr/bin/env python3
"""화면 숫자 읽기(py/hwblocks_hud.py, tools/hud_digits.py) 검사. 바뀐 부분만 본다. numpy 가 있는 파이썬(HW_PYTHON)으로 돈다.
합성 그림(5x7 점 글꼴을 주황색으로 찍고 배경 잡음·불꽃 번짐을 얹음)으로:
  1 표 만들기: 자리별 평균 그림이 손으로 센 값과 같고 덩어리 수가 안 맞는 표본은 건너뜀  2 따로 둔 표본 정확도 99%+ 이고 못 읽음은 틀림과 따로 셈
  3 못 읽을 때 모름(99): 빈 칸·덩어리 3개·너무 넓은 번짐  4 N틱 최빈값(흔들림 거르기·값 바뀐 직후 지연·동점·모름 건너뜀·오래되면 모름)
  5 저장->읽기 같은 읽기, 예전 꼴 표 파일  6 명령줄 train/eval 이 API 와 같은 결과(조각 좌표 --crop-origin 포함)  7 최빈값이 낱프레임 오독을 줄임"""
import json, os, subprocess, sys, tempfile
import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py'))
import hwblocks_hud as HUD

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


FONT = {
    0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], 1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], 3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], 5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], 7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], 9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100']}
REGION = (4, 15, 6, 30)       # 11 x 24
ORANGE = (240, 150, 40)


def render(value, rnd, noise=True, fire=False):
    im = rnd.integers(0, 60, (20, 40, 3)).astype(np.uint8) if noise else np.zeros((20, 40, 3), np.uint8)
    s = str(value); x = REGION[2] + 2 + (0 if len(s) == 2 else 6)
    for ch in s:
        for r, row in enumerate(FONT[int(ch)]):
            for c, b in enumerate(row):
                if b == '1': im[REGION[0] + 2 + r, x + c] = ORANGE
        x += 7
    if fire:   # 반투명 HUD 위로 비치는 불꽃: 글자와 먼 곳에 어두운 주황 번짐(색 상자 밖)
        im[REGION[0]:REGION[1], REGION[2] + 20:REGION[2] + 23] = (150, 80, 20)
    return im


rnd = np.random.default_rng(5)
train = [(render(v, rnd), v) for v in list(range(0, 30)) * 12]
rd = HUD.HudReader(REGION, cell_w=10, max_digits=2, thr=14.0)
info = rd.train(train)
# 1 표
hand = np.zeros((11, 10), np.float32)
for r, row in enumerate(FONT[7]):
    for c, b in enumerate(row):
        hand[2 + r, c] = float(b == '1')
ok('1 표 만들기: 숫자 7 의 평균 그림 = 손으로 찍은 글꼴과 같고 0~9 모두 표가 생김(건너뜀 %d)' % info['skipped'], np.allclose(rd.templates[7], hand) and info['digits_with_template'] == list(range(10)) and info['skipped'] == 0)
bad = [(render(5, rnd), 5), (np.zeros((20, 40, 3), np.uint8), 5)]   # 덩어리 수가 맞지 않는 표본(빈 그림 = 0덩어리, 라벨 1자리)
rd2 = HUD.HudReader(REGION); info2 = rd2.train(train + bad)
ok('1 덩어리 수가 자리 수와 다른 표본은 건너뛰고 알림 (건너뜀 %d)' % info2['skipped'], info2['skipped'] == 1 and np.allclose(rd2.templates[7], rd.templates[7]))
# 2 정확도
test = [(render(v, rnd, fire=(i % 5 == 0)), v) for i, v in enumerate(list(range(0, 30)) * 20)]
ev = rd.evaluate(test)
ok('2 따로 둔 표본(불꽃 번짐 20%% 섞음) 정확 %.2f%% 못 읽음 %.2f%% 틀림 %.2f%%' % (ev['exact_pct'], ev['unk_pct'], ev['wrong_pct']), ev['exact_pct'] >= 99.0 and ev['wrong'] == 0, ev)
ok('2 평가는 못 읽음(99)을 틀림과 따로 센다 (참값 99 로 위장해도 못 읽음은 틀림이 아님)', rd.evaluate([(np.zeros((20, 40, 3), np.uint8), 5)]) ['unk'] == 1 and rd.evaluate([(np.zeros((20, 40, 3), np.uint8), 5)])['wrong'] == 0)
# 3 모름
blank = np.zeros((20, 40, 3), np.uint8); three = blank.copy()
for k in range(3):
    three[REGION[0] + 2:REGION[0] + 9, REGION[2] + 1 + 7 * k:REGION[2] + 4 + 7 * k] = ORANGE   # 가로 3 덩어리 3개
wide = blank.copy(); wide[REGION[0] + 1:REGION[0] + 10, REGION[2]:REGION[2] + 18] = ORANGE
ok('3 빈 칸·덩어리 3개·너무 넓은 번짐은 모름(99)', rd.read(blank) == 99 and rd.read(three) == 99 and rd.read(wide) == 99, (rd.read(blank), rd.read(three), rd.read(wide)))
ok('3 표가 없으면 모름', HUD.HudReader(REGION).read(test[0][0]) == 99)
try:
    rd.read(np.zeros((20, 40), np.uint8)); shape_err = False
except ValueError:
    shape_err = True
ok('3 그림이 (높이, 너비, 3) 이 아니면 ValueError', shape_err)
# 4 최빈값
mf = HUD.ModeFilter(5, max_age=3)
seq = [5, 5, 5, 7, 5, 5]
got = [mf.push(v) for v in seq]
ok('4 최빈값: 낱프레임 오독(7)이 끼어도 5 로 거름 %s' % got, got == [5, 5, 5, 5, 5, 5])
mf = HUD.ModeFilter(5); got = [mf.push(v) for v in [5, 5, 5, 5, 5, 4, 4, 4, 4, 4]]
ok('4 값이 5 -> 4 로 바뀐 직후엔 옛 값이 남는 지연(3틱 뒤 바뀜) %s' % got, got == [5, 5, 5, 5, 5, 5, 5, 4, 4, 4], got)
mf = HUD.ModeFilter(4); got = [mf.push(v) for v in [3, 3, 8, 8]]
ok('4 동점이면 가장 최근 값 %s' % got, got == [3, 3, 3, 8], got)
mf = HUD.ModeFilter(5, max_age=2); got = [mf.push(v) for v in [6, 99, 99, 99, 6]]
ok('4 모름은 건너뛰고(값 유지) max_age 틱 넘게 못 읽으면 모름, 다시 읽히면 복구 %s' % got, got == [6, 6, 6, 99, 6], got)
ok('4 처음부터 모름이면 모름', HUD.ModeFilter(5).push(99) == 99)
# 5 저장
tmp = tempfile.mkdtemp(prefix='hud-')
p = os.path.join(tmp, 't.json'); rd.save(p); rd3 = HUD.HudReader.load(p)
ok('5 저장->읽기: 표·구역·색·문턱이 같고 읽기 결과가 같다', rd3.region == rd.region and rd3.colors == rd.colors and rd3.thr == rd.thr and all(rd.read(im) == rd3.read(im) for im, _ in test[:80]))
legacy = os.path.join(tmp, 'legacy.json'); json.dump({str(k): v.tolist() for k, v in rd.templates.items()}, open(legacy, 'w'))
rd4 = HUD.HudReader.load(legacy, region=REGION)
try:
    HUD.HudReader.load(legacy); legacy_err = False
except ValueError:
    legacy_err = True
ok('5 예전 꼴(숫자->그림 표만) 파일은 region 을 주면 읽히고 안 주면 오류', all(rd.read(im) == rd4.read(im) for im, _ in test[:80]) and legacy_err)
# 6 명령줄
crop_origin = (3, 2)       # 조각: 화면 좌표 (3,2) 에서 시작한다고 보고, 화면 좌표 region 을 준다
imgs = np.stack([im[crop_origin[0]:, crop_origin[1]:] for im, _ in train]); labs = np.array([v for _, v in train])
timgs = np.stack([im[crop_origin[0]:, crop_origin[1]:] for im, _ in test]); tlabs = np.array([v for _, v in test])
np.savez(os.path.join(tmp, 'tr.npz'), images=imgs, labels=labs); np.savez(os.path.join(tmp, 'te.npz'), images=timgs, labels=tlabs)
screen_region = REGION   # 화면 좌표 구역(조각의 왼쪽 위가 화면 (3,2) 이므로 도구가 조각 좌표로 바꿔 쓴다)
tool = os.path.join(HERE, 'hud_digits.py')
r = subprocess.run([sys.executable, tool, 'train', '--samples', os.path.join(tmp, 'tr.npz'), '--crop-origin', '%d,%d' % crop_origin, '--region', ','.join(map(str, screen_region)), '-o', os.path.join(tmp, 'cli.json')], capture_output=True, text=True)
tj = json.loads(r.stdout)
r2 = subprocess.run([sys.executable, tool, 'eval', '--table', os.path.join(tmp, 'cli.json'), '--samples', os.path.join(tmp, 'te.npz'), '--crop-origin', '%d,%d' % crop_origin, '--mode-n', '5'], capture_output=True, text=True)
ej = json.loads(r2.stdout)
ok('6 명령줄 train/eval: 조각 좌표(--crop-origin)를 화면 좌표로 받아도 API 와 같은 정확도 (%.2f%% 대 %.2f%%), 표가 같음' % (ej['exact_pct'], ev['exact_pct']),
   r.returncode == 0 and r2.returncode == 0 and ej['exact'] == ev['exact'] and 'mode' in ej and np.allclose(np.array(json.load(open(os.path.join(tmp, 'cli.json')))['templates']['7']), rd.templates[7]) and json.load(open(os.path.join(tmp, 'cli.json')))['region'] == list(REGION), (r.stderr, r2.stderr, ej, tj.get('skipped')))
r3 = subprocess.run([sys.executable, tool, 'eval', '--table', os.path.join(tmp, 'cli.json'), '--samples', os.path.join(tmp, 'te.npz'), '--crop-origin', '%d,%d' % crop_origin, '--labels-key', 'nokey'], capture_output=True, text=True)
ok('6 없는 키는 오류로 알림', r3.returncode != 0 and 'nokey' in (r3.stderr + r3.stdout))
# 7 최빈값 효과(시간 순서 재생: 값이 천천히 바뀌고, 낱프레임 15% 가 잘못 읽힘)
rr = np.random.default_rng(9); truth, reads = [], []
v = 3
for t in range(2000):
    if t % 40 == 0: v = int(rr.integers(0, 20))
    truth.append(v); reads.append(v if rr.random() > 0.15 else int(rr.integers(0, 30)))
mf = HUD.ModeFilter(5); filt = [mf.push(x) for x in reads]
raw_err = sum(a != b for a, b in zip(reads, truth)) / len(truth); mode_err = sum(a != b for a, b in zip(filt, truth)) / len(truth)
ok('7 낱프레임 오독 15%% 를 5틱 최빈값이 %.1f%% -> %.1f%% 로 줄임(남는 틀림은 값이 바뀐 직후 지연)' % (100 * raw_err, 100 * mode_err), mode_err < raw_err / 2, (raw_err, mode_err))
print('화면 숫자 읽기 검사 통과 %d건' % n_ok)
