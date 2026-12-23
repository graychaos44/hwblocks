#!/usr/bin/env python3
"""새 블록에서 허용하지 않는 입력을 Python 기준 빌더와 검사기도 막는지 확인한다."""
import copy
import json
import os
from pathlib import Path
import sys
os.environ['OMP_NUM_THREADS'] = '2'
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'py'))
import hwblocks_load as L
base = dict(version=1, cells=[dict(id='x',name='x',policy=1,min=-1,max=1,initial=0)],
            parts=[dict(id='x',op='source')], outputs=[], inputs=[])
checks = []
def reject(label, call):
    try:
        call()
    except (ValueError, AssertionError):
        checks.append(label)
    else:
        raise AssertionError('거부하지 못함: ' + label)
for divisor in [0, -2, 3, 10, 2**-149]:
    c=copy.deepcopy(base)
    c['parts'].append(dict(id='bad',op='divide',value='x',divisor=divisor))
    reject('나누기 ' + str(divisor), lambda: L.build(c))
for op in ['and','or','not']:
    c=copy.deepcopy(base)
    c['parts'].append(dict(id='bad',op=op,a='x',b='x'))
    reject('실수 논리 입력 ' + op, lambda: L.build(c))
c=copy.deepcopy(base)
c['parts'].append(dict(id='bad',op='clamp',value='x',low=2,high=1))
reject('뒤집힌 자르기 범위',lambda: L.build(c))
c=dict(version=1,cells=[dict(id='a',name='a',policy=1,min=0,max=1,grid=1,initial=1),
                      dict(id='b',name='b',policy=1,min=0,max=1,grid=1,initial=0)],
       parts=[dict(id='a',op='source'),dict(id='b',op='source')],outputs=[],
       onehot=[dict(name='방향',members=['a','b'])])
m=L.build(c)
for values in [[0,0],[1,1],[.5,.5]]:
    reject('원핫 입력 ' + str(values),lambda:m['검사기'](values))
summary=dict(passed=len(checks),failed=0,checks=checks)
out=Path(__file__).resolve().parents[1]/'out'
out.mkdir(exist_ok=True)
(out/'reject.summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
print('Python 오류 거부 %d건 통과' % len(checks))
