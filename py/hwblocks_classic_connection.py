"""Controlled v10 connector experiments. Test is evaluated only after selection."""
import os
for key in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'): os.environ[key]='2'
import sys,time,copy,json,hashlib
from pathlib import Path
import numpy as np
import torch
from torch import nn
import hwblocks_frozen as F
from hwblocks_connect import Connector
ROOT=Path(__file__).resolve().parents[1]
STORE=ROOT/'connections/classic'; STORE.mkdir(exist_ok=True)
torch.set_num_threads(2)
def write(path,obj):path.write_text(json.dumps(obj,indent=2)+'\n')
def acc_raw(raw,y,scene):
    with torch.no_grad():
        out=[]
        for b in raw.split(128):
            sc,v=F.scores(b,scene);out.append(F.output_from_scores(sc,v,scene))
        return float((torch.cat(out)==y).all(1).float().mean())
def data(scene,seed,noise):
    a=F.make_data(scene);base=torch.load(F.STORE/f'{scene}_{seed}.base.pt',weights_only=False)
    w2=base['W']+np.random.default_rng(seed+1000).normal(0,noise,base['W'].shape).astype(np.float32)
    x=torch.tensor(a['x']);z=x@torch.tensor(w2.T); y=torch.tensor(a['y']); ids=[torch.tensor(np.flatnonzero(a['split']==k)) for k in range(3)]
    return x,z,y,ids,base,w2

def supervised(scene,seed,noise,kind,lr=.008,steps=2000,batch=128):
    name=f'{scene}_{seed}_{noise}_{kind}_{lr}_{steps}_{batch}';path=STORE/(name+'.json')
    if path.exists():return json.loads(path.read_text())
    x,z,y,ids,base,w2=data(scene,seed,noise);tr,va,te=ids;d=x.shape[1];torch.manual_seed(seed+900)
    m=nn.Linear(d,d) if kind in ('linear_adam','lbfgs') else Connector(d,d)
    if kind in ('relu','relu_v10'):m.load_state_dict(base['core'])
    start=time.perf_counter();trace=[];best=None;bestkey=None;beststep=0
    def record(step):
        nonlocal best,bestkey,beststep
        with torch.no_grad():
            raw=m(z[va]);v=acc_raw(raw,y[va],scene);mse=float((raw-x[va]).square().mean())
        trace.append(dict(step=step,validation=v,mse=mse))
        key=(v,-mse)
        if bestkey is None or key>bestkey: bestkey=key;best=copy.deepcopy(m.state_dict());beststep=step
    if kind=='lstsq':
        # Float64 SVD, affine intercept; only training intermediate labels.
        za=torch.cat([z[tr].double(),torch.ones(len(tr),1,dtype=torch.float64)],1)
        solution=torch.linalg.lstsq(za,x[tr].double(),driver='gelsd').solution
        m=nn.Linear(d,d);m.weight.data.copy_(solution[:-1].T.float());m.bias.data.copy_(solution[-1].float());step=1;record(step)
    else:
        record(0)
        opt=torch.optim.LBFGS(m.parameters(),lr=1,max_iter=20,line_search_fn='strong_wolfe',tolerance_grad=1e-10,tolerance_change=1e-12) if kind=='lbfgs' else torch.optim.Adam(m.parameters(),lr=lr)
        gen=torch.Generator().manual_seed(seed+777)
        limit=30 if kind=='lbfgs' else steps
        for step in range(1,limit+1):
            if kind=='lbfgs':
                def closure():
                    opt.zero_grad();loss=(m(z[tr])-x[tr]).square().mean();loss.backward();return loss
                opt.step(closure)
            else:
                ii=tr[torch.randint(len(tr),(batch,),generator=gen)];opt.zero_grad();loss=(m(z[ii])-x[ii]).square().mean();loss.backward();
                if kind=='relu_v10':torch.nn.utils.clip_grad_norm_(m.parameters(),10)
                opt.step()
            if step% (1 if kind=='lbfgs' else (100 if kind=='relu_v10' and steps==2000 else 500))==0:record(step)
            if time.perf_counter()-start>=590:break
        if trace[-1]['step']!=step:record(step)
    elapsed=time.perf_counter()-start
    with torch.no_grad():end=acc_raw(m(z[te]),y[te],scene);end_recovery=float((F.quant(m(z[te]),scene)==x[te]).all(1).float().mean())
    final=copy.deepcopy(m.state_dict());m.load_state_dict(best)
    with torch.no_grad():selected=acc_raw(m(z[te]),y[te],scene); recovery=float((F.quant(m(z[te]),scene)==x[te]).all(1).float().mean())
    result=dict(scene=scene,seed=seed,noise=noise,kind=kind,lr=lr,requested_steps=steps,batch=batch,steps=step,seconds=elapsed,end=end,selected=selected,recovery=recovery,end_recovery=end_recovery,validation=bestkey[0],validation_mse=-bestkey[1],selected_step=beststep,trace=trace,w2_sha256=hashlib.sha256(w2.tobytes()).hexdigest())
    torch.save(dict(selected=best,final=final),STORE/(name+'.pt'));write(path,result);print(name,round(selected*100,2),round(elapsed,2),flush=True);return result

def blackbox(scene,seed,noise,kind):
    name=f'{scene}_{seed}_{noise}_{kind}_v2';path=STORE/(name+'.json')
    if path.exists():return json.loads(path.read_text())
    x,z,y,ids,base,w2=data(scene,seed,noise);tr,va,te=ids;d=z.shape[1];g=torch.Generator().manual_seed(seed+314)
    # Known OLD encoding inverse is a prior, never use W2 inverse or x labels.
    prior=torch.tensor(base['W'].T);rank=8;right=torch.randn(rank,d,generator=g)/d**.5
    left=torch.zeros(d,rank);sigma=.03;best=None;bestval=-1;trace=[];start=time.perf_counter()
    def raw(ii,a):return z[ii]@(prior+a@right).T
    def score(ii,a):return acc_raw(raw(ii,a),y[ii],scene)
    for step in range(61):
        if step%10==0:
            val=score(va,left);trace.append(dict(step=step,validation=val))
            if val>bestval:bestval=val;best=left.clone();beststep=step
        if step==60 or time.perf_counter()-start>55:break
        ii=tr[torch.randperm(len(tr),generator=g)[:64]]
        if kind=='hill':
            proposal=left+sigma*torch.randn(d,rank,generator=g)
            if score(ii,proposal)>score(ii,left):left=proposal
        else:
            population=left[None]+sigma*torch.randn(6,d,rank,generator=g)
            rewards=[score(ii,p) for p in population];elite=np.argsort(rewards)[-2:]
            left=population[elite].mean(0);sigma*=.98
    val=score(va,left)
    if val>bestval:bestval=val;best=left.clone();beststep=step
    elapsed=time.perf_counter()-start;end=score(te,left);selected=score(te,best)
    result=dict(scene=scene,seed=seed,noise=noise,kind=kind,steps=step,seconds=elapsed,end=end,selected=selected,validation=bestval,selected_step=beststep,trace=trace,rank=rank,population=6 if kind=='cem' else 1,train_batch=64)
    torch.save(dict(prior=prior,right=right,selected=best,final=left),STORE/(name+'.pt'));write(path,result);print(name,round(end*100,2),round(selected*100,2),round(elapsed,2),flush=True);return result

def run():
    for scene in ('maze','sichuan'):
        for noise in (0.,.05,.1):
            for seed in F.SEEDS:
                for kind in ('lstsq','linear_adam','lbfgs'):supervised(scene,seed,noise,kind)
                for lr,steps,batch in ((.008,2000,16),(.001,8000,128),(.003,20000,256),(.0003,20000,512)):
                    supervised(scene,seed,noise,'relu_v10',lr,steps,batch)
                for kind in ('hill','cem'):blackbox(scene,seed,noise,kind)
if __name__=='__main__':run()
