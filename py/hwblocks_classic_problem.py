"""End-label supervised planning baselines and size extrapolation."""
import os
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
import time,sys,copy,json,hashlib,collections
from pathlib import Path
import torch
import numpy as np
from torch.nn import functional as T
import hwblocks_frozen as F
import hwblocks_paths as P
from hwblocks_classic_nets import MazeNet,SichuanNet
ROOT=Path(__file__).resolve().parents[1];STORE=ROOT/'connections/classic';STORE.mkdir(exist_ok=True);torch.set_num_threads(2)
def save(p,d):p.write_text(json.dumps(d,indent=2)+'\n')
def maze_rule(row):
    n=row.shape[-1];w=row[0];s=int(row[1].argmax());t=int(row[2].argmax());dist={t:0};q=collections.deque([t])
    if w.flat[s] or w.flat[t]:return 0
    while q:
        p=q.popleft();r,c=divmod(p,n)
        for dr,dc in P.DIRS:
            rr,cc=r+dr,c+dc;v=rr*n+cc
            if 0<=rr<n and 0<=cc<n and not w[rr,cc] and v not in dist:dist[v]=dist[p]+1;q.append(v)
    if s not in dist:return 0
    if s==t:return 1
    r,c=divmod(s,n)
    for k,(dr,dc) in enumerate(P.DIRS):
        rr,cc=r+dr,c+dc
        if 0<=rr<n and 0<=cc<n and dist.get(rr*n+cc,10**9)==dist[s]-1:return k+2
    raise AssertionError('missing first step')
def maze_forward(row):
    n=row.shape[-1];s=int(row[1].argmax());t=int(row[2].argmax());w=row[0]
    if w.flat[s] or w.flat[t]:return 0
    if s==t:return 1
    q=collections.deque([(s,-1)]);seen={s}
    while q:
        u,first=q.popleft();r,c=divmod(u,n)
        for k,(dr,dc) in enumerate(P.DIRS):
            rr,cc=r+dr,c+dc;v=rr*n+cc
            if not(0<=rr<n and 0<=cc<n) or w[rr,cc] or v in seen:continue
            f=k if first<0 else first
            if v==t:return f+2
            seen.add(v);q.append((v,f))
    return 0

def large_data(n,seed):
    path=STORE/f'maze_{n}_{seed}.npz'
    if path.exists():return dict(np.load(path))
    rng=np.random.default_rng(10028+seed);xs=[];ys=[];counts=[0,0];seen=set();attempts=0
    while min(counts)<256:
        attempts+=1;g=np.random.default_rng(int(rng.integers(2**31)));row=np.zeros((3,n,n),np.float32)
        row[0]=g.random((n,n))<g.uniform(.1,.65);s,t=g.integers(n*n,size=2);row[1].flat[s]=1;row[2].flat[t]=1;row[0].flat[s]=row[0].flat[t]=0
        key=row.tobytes()
        if key in seen:continue
        y=maze_rule(row);k=int(y>0)
        if counts[k]>=256:continue
        counts[k]+=1;seen.add(key);xs.append(row);ys.append(y)
    data=dict(x=np.array(xs),y=np.array(ys),attempts=np.array(attempts));np.savez(path,**data);return data

def prepare(scene):
    d=F.make_data(scene);y=d['y']
    if scene=='maze':
        x=d['x'].reshape(-1,3,8,8);target=np.where(y[:,0]==0,0,np.where(y[:,1:].sum(1)==0,1,y[:,1:].argmax(1)+2))
    else:
        raw=torch.tensor(d['x']).long();one=T.one_hot(raw,6).permute(0,2,1).reshape(-1,6,4,5).float();x=T.pad(one,(1,1,1,1)).numpy();x[:,0,0,:]=1;x[:,0,-1,:]=1;x[:,0,:,0]=1;x[:,0,:,-1]=1
        target=np.where(y[:,0]==0,0,y[:,1]+1).astype(np.int64)
    return torch.tensor(x),torch.tensor(target).long(),[torch.tensor(np.flatnonzero(d['split']==k)) for k in range(3)]

def measure(m,x,y,iters):
    with torch.no_grad():pred=torch.cat([m(b,iters).argmax(1) for b in x.split(64)])
    return float((pred==y).float().mean())

def fit(scene,kind,seed):
    name=f'problem_{scene}_{kind}_{seed}';path=STORE/(name+'.json')
    if path.exists():return json.loads(path.read_text())
    torch.manual_seed(seed);x,y,ids=prepare(scene);tr,va,te=ids;m=MazeNet(kind) if scene=='maze' else SichuanNet()
    opt=torch.optim.Adam(m.parameters(),lr=.001);g=torch.Generator().manual_seed(seed+777);start=time.perf_counter();best=-1;saved=None;beststep=0;trace=[];iters=8
    def record(step):
        nonlocal best,saved,beststep
        v=measure(m,x[va],y[va],iters);trace.append(dict(step=step,validation=v,seconds=time.perf_counter()-start))
        if v>best:best=v;saved=copy.deepcopy(m.state_dict());beststep=step
    record(0)
    for step in range(1,4001):
        ii=tr[torch.randint(len(tr),(64,),generator=g)];out=m(x[ii],iters);loss=T.cross_entropy(out,y[ii]);opt.zero_grad();loss.backward();torch.nn.utils.clip_grad_norm_(m.parameters(),10);opt.step()
        if step%200==0:record(step);print(name,'step',step,'validation',trace[-1]['validation'],flush=True)
        if time.perf_counter()-start>=580:break
    if trace[-1]['step']!=step:record(step)
    elapsed=time.perf_counter()-start;final=copy.deepcopy(m.state_dict());end=measure(m,x[te],y[te],iters);m.load_state_dict(saved);selected=measure(m,x[te],y[te],iters)
    bigger={}
    if scene=='maze':
        for n in (12,16):
            data=large_data(n,seed);bigger[str(n)]=measure(m,torch.tensor(data['x']),torch.tensor(data['y']),int(8*(n/8)**2))
    result=dict(scene=scene,kind=kind,seed=seed,steps=step,seconds=elapsed,parameters=sum(p.numel() for p in m.parameters()),end=end,selected=selected,validation=best,selected_step=beststep,bigger=bigger,trace=trace,iterations=iters,lr=.001,batch=64,training_sha256=hashlib.sha256(x[tr].numpy().tobytes()).hexdigest())
    torch.save(dict(selected=saved,final=final),STORE/(name+'.pt'));save(path,result);print(name,'DONE',selected,bigger,elapsed,flush=True);return result

def classical():
    records=[]
    for seed in F.SEEDS:
        for n in (8,12,16):
            if n==8:
                x,y,ids=prepare('maze');rows=x[ids[2]].numpy();yy=y[ids[2]].numpy()
            else:d=large_data(n,seed);rows=d['x'];yy=d['y']
            start=time.perf_counter();got=np.array([maze_forward(r) for r in rows]);elapsed=time.perf_counter()-start
            assert np.array_equal(got,yy)
            records.append(dict(scene='maze',seed=seed,size=n,accuracy=float(np.mean(got==yy)),seconds=elapsed,boards=len(yy)))
        d=F.make_data('sichuan');ii=d['split']==2;start=time.perf_counter();got=np.array([P.sichuan_rule(row) for row in d['x'][ii]]);elapsed=time.perf_counter()-start
        assert np.array_equal(got,d['y'][ii]);records.append(dict(scene='sichuan',seed=seed,size=20,accuracy=float(np.mean((got==d['y'][ii]).all(1))),seconds=elapsed,boards=len(got)))
    save(STORE/'classical.json',records)
def run():
    classical()
    for scene,kind in [('maze','vin'),('maze','dt'),('sichuan','dt')]:
        for seed in F.SEEDS:fit(scene,kind,seed)
if __name__=='__main__':run()
