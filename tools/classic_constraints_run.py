#!/usr/bin/env python3
"""Alternating discrete feasibility projection and ridge fitting; action labels only."""
import os,sys,time,json
from pathlib import Path
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'py'))
import torch,numpy as np
import hwblocks_classic_connection as C
import hwblocks_frozen as F
torch.set_num_threads(2)
def fit(scene,seed,noise):
    name=f'{scene}_{seed}_{noise}_constraints';path=C.STORE/(name+'.json')
    if path.exists():return
    _,z,y,ids,base,_=C.data(scene,seed,noise);tr,va,te=ids;d=z.shape[1];prior=torch.tensor(base['W']);a=prior.clone();g=torch.Generator().manual_seed(seed+913)
    start=time.perf_counter();best=a.clone();bestval=-1;beststep=0;trace=[]
    def score(ii,w):return C.acc_raw(z[ii]@w,y[ii],scene)
    for step in range(21):
        val=score(va,a);trace.append(dict(step=step,validation=val))
        if val>bestval:bestval=val;best=a.clone();beststep=step
        if step==20 or time.perf_counter()-start>55:break
        ii=tr[torch.randperm(len(tr),generator=g)[:512]];raw=z[ii]@a
        # Feasible candidate search around current continuous prediction, no x labels.
        proposed=raw[:,None,:]+torch.randn(len(ii),8,d,generator=g)*torch.linspace(.0,1.,8)[None,:,None]
        candidates=F.quant(proposed.flatten(0,1),scene).reshape(len(ii),8,d)
        with torch.no_grad():
            predictions=[]
            for chunk in candidates.flatten(0,1).split(128):
                sc,v=F.scores(chunk,scene);predictions.append(F.output_from_scores(sc,v,scene))
            pred=torch.cat(predictions).reshape(len(ii),8,-1)
        feasible=(pred==y[ii,None,:]).all(-1);cost=(candidates-raw[:,None]).square().mean(-1);cost[~feasible]=float('inf');ok=feasible.any(1)
        if ok.sum()<8:continue
        target=candidates[torch.arange(len(ii)),cost.argmin(1)][ok].double();zz=z[ii[ok]].double();ridge=1.;eye=torch.eye(d,dtype=torch.float64)
        a=torch.linalg.solve(zz.T@zz+ridge*eye,zz.T@target+ridge*prior.double()).float()
    elapsed=time.perf_counter()-start;result=dict(scene=scene,seed=seed,noise=noise,kind='constraints',steps=step,seconds=elapsed,end=score(te,a),selected=score(te,best),validation=bestval,selected_step=beststep,trace=trace,batch=512,candidates=8)
    torch.save(dict(selected=best,final=a),C.STORE/(name+'.pt'));C.write(path,result);print(name,result['end'],result['selected'],elapsed,flush=True)
if __name__=='__main__':
    for scene in ('maze','sichuan'):
        for noise in (0.,.05,.1):
            for seed in F.SEEDS:fit(scene,seed,noise)
