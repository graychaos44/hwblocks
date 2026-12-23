#!/usr/bin/env python3
"""색 막대그래프(py/hwblocks_colorbars.py, tools/color_bars.py) 검사. 바뀐 부분만 본다. numpy 가 있는 파이썬(HW_PYTHON)으로 돈다.
  1 uint8 넘침 방지: 순진한 uint8 식은 틀리고 부품은 픽셀마다 파이썬 정수 계산과 같다(bits 1..8)  2 막대그래프: 합 = 픽셀 수·영역·마스크·대표색·상위 정렬
  3 두 그림 비교: 같으면 0, 안 겹치면 1, 손으로 센 값, uint8 빼기 넘침 방지  4 색 상자 세기  5 오류  6 명령줄"""
import json, os, subprocess, sys, tempfile
import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'py'))
import hwblocks_colorbars as CB

n_ok = 0


def ok(name, cond, detail=''):
    global n_ok
    if not cond:
        print('실패 ' + name + ' ' + str(detail)); sys.exit(1)
    n_ok += 1; print('통과 ' + name)


rng = np.random.default_rng(1)
im = rng.integers(0, 256, (40, 50, 3), dtype=np.uint8)
im[0, 0] = (255, 255, 255); im[0, 1] = (255, 0, 255); im[0, 2] = (250, 249, 255)
# 1 넘침
r, g, b = im[..., 0], im[..., 1], im[..., 2]
naive = ((r >> 5) * 8 + (g >> 5)) * 8 + (b >> 5)          # uint8 이라 255>>5 = 7 이어도 (7*8+7)*8+7 = 511 이 uint8 에서 넘침
q = CB.quantize(im, 3)
ref = np.array([[((int(p[0]) >> 5) << 6) | ((int(p[1]) >> 5) << 3) | (int(p[2]) >> 5) for p in row] for row in im])
ok('1 순진한 uint8 식은 넘쳐 틀리고(%d칸 어긋남), 부품은 픽셀마다 파이썬 정수 계산과 같다(int32)' % int((naive.astype(np.int32) != ref).sum()), (naive.astype(np.int32) != ref).any() and np.array_equal(q, ref) and q.dtype == np.int32)
good = True
for bits in range(1, 9):
    s = 8 - bits
    rf = np.array([[((int(p[0]) >> s) << (2 * bits)) | ((int(p[1]) >> s) << bits) | (int(p[2]) >> s) for p in row] for row in im[:6]])
    good &= np.array_equal(CB.quantize(im[:6], bits), rf) and CB.quantize(im[:6], bits).max() < CB.n_bins(bits)
ok('1 bits 1..8 모두 파이썬 정수 계산과 같고 번호가 (2^bits)^3 안', good)
ok('1 흰색 (255,255,255) 은 마지막 칸(511), 검정은 0', CB.quantize(np.array([[[255, 255, 255], [0, 0, 0]]], np.uint8), 3).tolist() == [[511, 0]])
# 2 막대그래프
h = CB.histogram(im, bits=3)
ok('2 막대그래프: 칸 512개, 합 = 픽셀 수 %d, int64' % (40 * 50), len(h) == 512 and h.sum() == 2000 and h.dtype == np.int64)
reg = (5, 15, 10, 30)
hr = CB.histogram(im, reg)
ok('2 영역: 합 = 영역 픽셀 수(200), 영역 밖 값은 안 센다', hr.sum() == 200 and np.array_equal(hr, np.bincount(CB.quantize(im[5:15, 10:30]).reshape(-1), minlength=512)))
mask = np.zeros((10, 20), bool); mask[:, :5] = True
ok('2 마스크: 참인 픽셀(50개)만', CB.histogram(im, reg, mask=mask).sum() == 50)
flat = np.zeros((10, 10, 3), np.uint8); flat[:, :] = (200, 100, 20); flat[:3] = (10, 10, 10)
bs = CB.bars(CB.histogram(flat), top=5)
ok('2 상위 막대: 많은 순(70%%, 30%%), 대표색은 칸 가운데(%s), 0 픽셀 칸은 안 나옴' % (bs[0]['rgb'],), len(bs) == 2 and abs(bs[0]['fraction'] - 0.7) < 1e-12 and bs[0]['rgb'] == (208, 112, 16) and bs[1]['rgb'] == (16, 16, 16) and '#' in CB.render_text(bs).splitlines()[0])
# 3 비교
a1 = np.zeros((10, 10, 3), np.uint8); a1[:] = (250, 10, 10); a2 = np.zeros((10, 10, 3), np.uint8); a2[:] = (10, 10, 250)
half = a1.copy(); half[:5] = (10, 10, 250)
ok('3 같은 그림 거리 0, 색이 하나도 안 겹치면 l1=1·cosine=1, 반만 바뀌면 l1=0.5 · chi2=2/3', CB.distance(CB.histogram(a1), CB.histogram(a1)) == 0 and CB.distance(CB.histogram(a1), CB.histogram(a2)) == 1.0 and abs(CB.distance(CB.histogram(a1), CB.histogram(a2), 'cosine') - 1.0) < 1e-12
   and abs(CB.distance(CB.histogram(a1), CB.histogram(half)) - 0.5) < 1e-12 and abs(CB.distance(CB.histogram(a1), CB.histogram(half), 'chi2') - 2 / 3) < 1e-12 and abs(CB.distance(CB.histogram(a1), CB.histogram(half), 'intersection') - 0.5) < 1e-12)
ok('3 픽셀 비율: uint8 끼리 빼면 10-250 이 넘쳐 6 이 되지만 int32 로 빼서 바뀐 픽셀로 센다 (바뀐 비율 %.2f)' % CB.pixel_diff(a1, half), CB.pixel_diff(a1, half) == 0.5 and CB.pixel_diff(a1, half, tol=300) == 0.0 and int(np.uint8(10) - np.uint8(250)) != -240)
c = CB.compare(a1, half)
ok('3 compare: l1·chi2·cosine·바뀐 픽셀 비율을 한 번에, 크기가 다르면 픽셀 비율만 빠짐', abs(c['l1'] - 0.5) < 1e-12 and c['changed_fraction'] == 0.5 and 'changed_fraction' not in CB.compare(a1, np.zeros((5, 5, 3), np.uint8)))
ok('3 합이 다른 영역도 비율로 잰다(2배 크기 같은 분포 거리 0)', CB.distance(CB.histogram(np.concatenate([a1, a1])), CB.histogram(a1)) == 0.0)
# 4 상자
ok('4 색 상자 세기: 양 끝 포함, 영역 지원 (250,10,10) 100개', CB.box_count(a1, (240, 0, 0), (255, 20, 20)) == 100 and CB.box_count(a1, (251, 0, 0), (255, 20, 20)) == 0 and CB.box_count(a1, (250, 10, 10), (250, 10, 10), region=(0, 5, 0, 10)) == 50)
# 5 오류
def raises(f):
    try: f(); return False
    except ValueError: return True
ok('5 오류: 모양이 틀린 그림·영역 밖·bits 범위·빈 분포·칸 수가 다른 비교·metric 이름', raises(lambda: CB.quantize(np.zeros((4, 4), np.uint8))) and raises(lambda: CB.histogram(im, (0, 99, 0, 5))) and raises(lambda: CB.histogram(im, bits=9))
   and raises(lambda: CB.distance(np.zeros(512), h)) and raises(lambda: CB.distance(CB.histogram(im, bits=2), h)) and raises(lambda: CB.distance(h, h, 'foo')) and raises(lambda: CB.histogram(im, reg, mask=np.zeros((3, 3), bool))))
# 6 명령줄
tmp = tempfile.mkdtemp(prefix='cb-'); pa, pb = os.path.join(tmp, 'a.npy'), os.path.join(tmp, 'b.npy'); np.save(pa, a1); np.save(pb, half)
tool = os.path.join(HERE, 'color_bars.py')
run = lambda *a: subprocess.run([sys.executable, tool, *a], capture_output=True, text=True)
r1 = run('hist', '--image', pa, '--json'); j1 = json.loads(r1.stdout)
r2 = run('diff', '--a', pa, '--b', pb, '--json'); j2 = json.loads(r2.stdout)
r3 = run('count', '--image', pa, '--lo', '240,0,0', '--hi', '255,20,20')
r4 = run('hist', '--image', pa, '--region', '0,99,0,5')
ok('6 명령줄: hist(상위 막대 JSON)·diff(l1 0.5)·count(100)·잘못된 영역은 오류 종료 2', j1['bars'][0]['fraction'] == 1.0 and abs(j2['l1'] - 0.5) < 1e-9 and r3.stdout.strip() == '100' and r4.returncode == 2 and '밖' in r4.stderr, (r1.stderr, r4.stderr))
print('색 막대그래프 검사 통과 %d건' % n_ok)
