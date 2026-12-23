#!/usr/bin/env python3
import os
os.environ['OMP_NUM_THREADS']='2'
import sys,json,subprocess,time
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'py'))
import hwblocks_paths as P

def js(cfile,x):
    f=ROOT/'out/paths.inputs.json';P.dump(f,x.tolist())
    code="const H=require('./web/hwcore.js'),fs=require('fs');const p=H.compile(JSON.parse(fs.readFileSync(process.argv[1]))),r=H.createRunner(p);console.log(JSON.stringify({statistics:H.statistics(p),outputs:JSON.parse(fs.readFileSync(process.argv[2])).map(x=>Object.values(r.step(x).outputs))}));"
    return json.loads(subprocess.check_output(['node','-e',code,str(cfile),str(f)],cwd=ROOT))


def failure_cases():
    """고장·경계 사례를 회로 없이 규칙 함수 직접 호출로 검증한다. (실패 사례 시험)"""
    import itertools
    Z=[0,0,0,0,0]; done=[]
    def mrow(wall,s,t,n):
        x=np.zeros(3*n*n,np.float32); x[:n*n]=wall; x[n*n+s]=1; x[2*n*n+t]=1; return x
    w=np.zeros(64,np.float32); w[0]=1
    assert P.maze_rule_n(mrow(w,0,63,8),8)==Z; done.append('maze 출발 벽')
    w=np.zeros(64,np.float32); w[63]=1
    assert P.maze_rule_n(mrow(w,0,63,8),8)==Z; done.append('maze 도착 벽')
    w=np.zeros((8,8),np.float32); w[0,1]=w[1,0]=1
    assert P.maze_rule_n(mrow(w.flat,0,63,8),8)==Z; done.append('maze 접근 불가')
    assert P.maze_rule_n(mrow(np.zeros(64,np.float32),5,5,8),8)==[1,0,0,0,0]; done.append('maze 출발=도착')
    rows=P.boundary_rows('maze')+list(P.random_rows('maze',300,7))
    assert all(P.maze_rule(r)[:5]==P.maze_rule_n(r,8)[:5] for r in rows); done.append('maze 규칙 일반판 일치')
    assert P.sichuan_rule_n(np.zeros(20,np.float32),4,5)==[0,-1]; done.append('sie 빈 판')
    x=np.zeros(20,np.float32); x[0]=x[1]=5
    assert P.sichuan_rule_n(x,4,5)==[1,0]; done.append('sie 인접 짝')
    x=np.zeros(4,np.float32); x[0]=x[3]=5; x[1]=x[2]=3
    assert P.sichuan_rule_n(x,2,2)==[0,-1]; done.append('sie 꺾임3 불가')
    def rule_via_routes(x,h,w):
        masks,owner=P.routes_n(h,w)
        for k,(ai,bi) in enumerate(itertools.combinations(range(h*w),2)):
            if not x[ai] or x[ai]!=x[bi]: continue
            occ=(np.asarray(x)!=0).astype(np.float32); occ[ai]=0; occ[bi]=0
            if (masks[owner==k]@occ==0).any(): return [1,k]
        return [0,-1]
    rng=np.random.default_rng(11); bad=0
    for (h,w) in [(2,2),(4,5)]:
        for _ in range(60):
            x=(rng.integers(0,4,h*w)*(rng.random(h*w)<rng.uniform(.3,1))).astype(np.float32)
            if P.sichuan_rule_n(x,h,w)!=rule_via_routes(x,h,w): bad+=1
    assert bad==0; done.append('sie 규칙=경로열거 120판')
    a1=P.routes_n(3,3); a2=P.routes_n(3,3); P._ROUTES_CACHE.clear(); a3=P.routes_n(3,3)
    assert a1 is a2; done.append('routes 캐시 동일 객체')
    assert np.array_equal(a1[0],a3[0]) and np.array_equal(a1[1],a3[1]); done.append('routes 캐시 재계산 일치')
    masks,owner=P.routes_n(4,5)
    assert all(len(set(map(tuple,masks[owner==k])))==(owner==k).sum() for k in range(6)); done.append('routes 짝별 마스크 중복 없음')
    assert masks.ndim==2 and masks.shape[1]==20 and owner.min()>=0 and owner.max()<190; done.append('routes 모양')
    r1=P.random_rows('maze',50,3)
    assert np.array_equal(r1,P.random_rows('maze',50,3)) and not np.array_equal(r1,P.random_rows('maze',50,4)) and r1.shape[1]==192; done.append('maze random 재현')
    s1=P.random_rows('sichuan',50,3)
    assert np.array_equal(s1,P.random_rows('sichuan',50,3)) and not np.array_equal(s1,P.random_rows('sichuan',50,4)) and s1.shape[1]==20; done.append('sie random 재현')
    print('failure_cases',len(done),'passed',flush=True)
    return len(done)

def check():
    results=[]
    failure_cases()
    for scene,rule in [('maze',P.maze_rule),('sichuan',P.sichuan_rule)]:
        start=time.perf_counter();file=ROOT/f'library/pathfinding/{scene}.json';c=json.loads(file.read_text());test=json.loads(file.with_suffix('.test.json').read_text())
        rows=np.concatenate([np.array([p['input'] for p in test['pairs']],np.float32),P.random_rows(scene,10000,20261028)])
        want=np.array([rule(x) for x in rows],np.float32)
        assert np.array_equal(want[:len(test['pairs'])],np.array([p['expected'] for p in test['pairs']]))
        py=P.evaluate(c,rows);actual=js(file,rows);j=np.array(actual['outputs'],np.float32)
        assert np.array_equal(py.view(np.uint32),want.view(np.uint32)),(scene,'Python/rule',np.flatnonzero(np.any(py!=want,axis=1))[:10])
        assert np.array_equal(j.view(np.uint32),py.view(np.uint32)),(scene,'JS/Python')
        results.append(dict(scene=scene,boards=len(rows),random_boards=10000,test_pairs=len(test['pairs']),mismatches=0,seconds=time.perf_counter()-start,network=actual['statistics']))
        print(scene,'boards',len(rows),'layers',actual['statistics']['layers'],'weights',actual['statistics']['weights'],'mismatches',0,flush=True)
    P.dump(ROOT/'out/paths.summary.json',results)
if __name__=='__main__':check()
