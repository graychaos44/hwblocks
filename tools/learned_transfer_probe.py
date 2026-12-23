#!/usr/bin/env python3
"""Retrospective fixed-budget held-out threshold measurement, without early stopping."""
import os
os.environ['OMP_NUM_THREADS']='2'
import sys, json, time, copy
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'py'))
import hwblocks_connect as C
from hwblocks_torch import load_torch
torch = load_torch('학습 연결 전이 실험')
import numpy as np

def run():
    data=C.make_data(); ledger=[json.loads(s) for s in (C.STORE/'ledger.jsonl').read_text().splitlines()]
    lookup={r['id']:r for r in ledger}; result=[]
    for scene in data:
        for relation in ['unrelated','similar']:
            for seed in [11,22,33]:
                x,y,test=data[scene]; source=lookup[f'{scene}_linear_output_{seed}']
                bank,_=C.load_net(source); traces=[]; ids=[]
                for origin in ['scratch','warehouse']:
                    name=f'transfer_{scene}_{relation}_{seed}_{origin}'; record=lookup[name]; ids.append(name)
                    final,m=C.load_net(record); z=C.encode(x,m)
                    torch.manual_seed(seed+100); net=C.Connector(z.shape[-1],x.shape[-1])
                    if origin=='warehouse': net.load_state_dict(bank.state_dict())
                    opt=torch.optim.Adam(net.parameters(),lr=.008); rng=np.random.default_rng(seed+600)
                    zt=torch.tensor(z[~test]); yt=torch.tensor(y[~test]); zv=torch.tensor(z[test]); yv=torch.tensor(y[test]); trace=[]
                    start=time.perf_counter(); evaluation=0
                    for step in range(1,C.STEPS+1):
                        idx=torch.tensor(rng.integers(len(zt),size=min(C.BATCH,len(zt))))
                        loss=(C.body(C.adapt(net(zt[idx]),scene),scene)-yt[idx]).square().mean()
                        opt.zero_grad();loss.backward();torch.nn.utils.clip_grad_norm_(net.parameters(),10);opt.step()
                        if step==1 or step%20==0:
                            train_seconds=time.perf_counter()-start-evaluation
                            t=time.perf_counter()
                            with torch.no_grad():
                                ps=torch.cat([C.body(C.adapt(net(chunk),scene),scene) for chunk in zv.split(512)])
                                accuracy=float((ps==yv).float().mean())
                            evaluation+=time.perf_counter()-t
                            trace.append(dict(step=step,seconds=train_seconds,wall_seconds=time.perf_counter()-start,accuracy=accuracy))
                    assert all(torch.equal(a,b) for a,b in zip(net.parameters(),final.parameters())),name
                    traces.append(trace)
                target=min(.95,lookup[ids[0]]['accuracy'])
                # float32 fraction vs exact Python fraction requires a small equality tolerance.
                hits=[next((p for p in tr if p['accuracy']+1e-7>=target),None) for tr in traces]
                result.append(dict(scene=scene,relation=relation,seed=seed,target=target,hits=hits,traces=traces,records=ids))
                C.dump(C.STORE/'transfer_traces.json',result)
                print(scene,relation,seed,[h['step'] if h else None for h in hits],flush=True)
if __name__=='__main__': run()
