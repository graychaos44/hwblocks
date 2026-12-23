#!/usr/bin/env python3
"""Read-only verification of completed experiments, hashes and saved predictions."""
import os,sys,json,hashlib
from pathlib import Path
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'py'))
import torch,numpy as np
from torch import nn
import hwblocks_classic_connection as C
import hwblocks_classic_problem as P
from hwblocks_connect import Connector
from hwblocks_classic_nets import MazeNet,SichuanNet
from classic_source_check import check as source_check
torch.set_num_threads(2)
def run():
 source_check();checked=[];manifest={};fail=[]
 for scene in ('maze','sichuan'):
  p=ROOT/f'connections/frozen/{scene}.data.npz';manifest[scene]=hashlib.sha256(p.read_bytes()).hexdigest()
  for noise in (0.,.05,.1):
   for seed in (11,22,33):
    x,z,y,ids,base,w2=C.data(scene,seed,noise);te=ids[2];d=x.shape[1]
    if noise:
     original=torch.load(ROOT/f'connections/frozen/{scene}_{seed}_{noise}_ceiling_input.pt',weights_only=False)
     assert np.array_equal(w2,original['W2'])
    for kind in ('lstsq','linear_adam','lbfgs','relu_v10'):
     p=C.STORE/f'{scene}_{seed}_{noise}_{kind}_0.008_2000_{16 if kind=="relu_v10" else 128}.json'
     if not p.exists():fail.append(p.name);continue
     r=json.loads(p.read_text());weights=torch.load(p.with_suffix('.pt'),weights_only=False)
     m=Connector(d,d) if kind=='relu_v10' else nn.Linear(d,d);m.load_state_dict(weights['selected'])
     with torch.no_grad():a=C.acc_raw(m(z[te]),y[te],scene);recovery=float((C.F.quant(m(z[te]),scene)==x[te]).all(1).float().mean())
     assert a==r['selected'] and recovery==r['recovery'],p.name
     assert r['w2_sha256']==hashlib.sha256(w2.tobytes()).hexdigest()
     checked.append(p.name)
 for scene in ('maze','sichuan'):
  for noise in (0.,.05,.1):
   for seed in (11,22,33):
    x,z,y,ids,base,w2=C.data(scene,seed,noise);te=ids[2];d=x.shape[1]
    for lr,steps,batch in ((.001,8000,128),(.003,20000,256),(.0003,20000,512)):
     p=C.STORE/f'{scene}_{seed}_{noise}_relu_v10_{lr}_{steps}_{batch}.json'
     if not p.exists():fail.append(p.name);continue
     r=json.loads(p.read_text());weights=torch.load(p.with_suffix('.pt'),weights_only=False);m=Connector(d,d)
     for state,key in [('selected','selected'),('final','end')]:
      m.load_state_dict(weights[state]);assert all(torch.isfinite(v).all() for v in m.state_dict().values())
      with torch.no_grad():assert C.acc_raw(m(z[te]),y[te],scene)==r[key],p.name
     checked.append(p.name)
    for kind in ('hill','cem','constraints'):
     p=C.STORE/f'{scene}_{seed}_{noise}_{kind}{"_v2" if kind!="constraints" else ""}.json'
     if not p.exists():fail.append(p.name);continue
     r=json.loads(p.read_text());weights=torch.load(p.with_suffix('.pt'),weights_only=False)
     for state,key in [('selected','selected'),('final','end')]:
      raw=z[te]@weights[state] if kind=='constraints' else z[te]@(weights['prior']+weights[state]@weights['right']).T
      assert torch.isfinite(raw).all();assert C.acc_raw(raw,y[te],scene)==r[key],p.name
     checked.append(p.name)
 for scene,kind in [('maze','vin'),('maze','dt'),('sichuan','dt')]:
  for seed in (11,22,33):
   p=C.STORE/f'problem_{scene}_{kind}_{seed}.json'
   if not p.exists():fail.append(p.name);continue
   r=json.loads(p.read_text());m=MazeNet(kind) if scene=='maze' else SichuanNet();assert sum(p.numel() for p in m.parameters())==r['parameters'];weights=torch.load(p.with_suffix('.pt'),weights_only=False);m.load_state_dict(weights['selected']);x,y,ids=P.prepare(scene)
   assert P.measure(m,x[ids[2]],y[ids[2]],8)==r['selected']
   with torch.no_grad():assert all(torch.isfinite(m(b,8)).all() for b in x[ids[2]].split(64))
   m.load_state_dict(weights['final']);assert P.measure(m,x[ids[2]],y[ids[2]],8)==r['end'];m.load_state_dict(weights['selected'])
   for n in ((12,16) if scene=='maze' else ()):
    data=P.large_data(n,seed)
    assert len(set(r.tobytes() for r in data['x']))==512 and int(sum(data['y']>0))==256
    with torch.no_grad():assert all(torch.isfinite(m(b,int(8*(n/8)**2))).all() for b in torch.tensor(data['x']).split(64))
    assert P.measure(m,torch.tensor(data['x']),torch.tensor(data['y']),int(8*(n/8)**2))==r['bigger'][str(n)]
   checked.append(p.name)
 result=dict(checked=checked,missing=fail,data_sha256=manifest,torch_version=torch.__version__,numpy_version=np.__version__,checkpoint_sha256={name:hashlib.sha256((C.STORE/name).with_suffix('.pt').read_bytes()).hexdigest() for name in checked},large_data_sha256={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in C.STORE.glob('maze_*_*.npz')})
 (C.STORE/'manifest.json').write_text(json.dumps(result,indent=2)+'\n');print('replay checked',len(checked),'missing',len(fail));assert not fail
if __name__=='__main__':run()
