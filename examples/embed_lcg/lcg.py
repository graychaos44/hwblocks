#!/usr/bin/env python3
"""공유 LCG 예시(파이썬): lcg.js 와 같은 씨앗·같은 식으로 입력열을 만들고, 토글 회로를 보지 않고 쓴 기준 식으로 출력을 낸다.
호스트가 파이썬이든 JS든 러스트든 입력열이 같아서 회로 출력 대조가 파일 없이 된다.
  x[n+1] = (x[n] * 1664525 + 1013904223) mod 2^32 ,  입력 비트 = x >> 31
실행: python3 examples/embed_lcg/lcg.py [씨앗] [틱 수]   (표준 라이브러리만 씁니다)"""
import sys
seed = int(sys.argv[1]) if len(sys.argv) > 1 else 20261209
n = int(sys.argv[2]) if len(sys.argv) > 2 else 64
def lcg(s):
    x = s & 0xFFFFFFFF
    while True:
        x = (x * 1664525 + 1013904223) & 0xFFFFFFFF
        yield x
g = lcg(seed)
g5 = lcg(seed); first = [next(g5) for _ in range(5)]
bits = [next(g) >> 31 for _ in range(n)]
on, outs = 0, []
for b in bits:                # 토글 기준(회로의 '다음 켜짐'): 입력 1 이면 켜짐을 뒤집는다
    on = 1 - on if b else on
    outs.append(on)
print('첫 값 5개 ' + ' '.join(map(str, first)))
print(f"{seed} {n} {sum(bits)} {sum(outs)} {''.join(map(str, outs))}")
