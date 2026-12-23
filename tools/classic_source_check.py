#!/usr/bin/env python3
"""Executable upstream vs port, matched inputs and weights, no training."""
import os,sys,json,hashlib
from pathlib import Path
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
ROOT=Path(__file__).resolve().parents[1];sys.path[:0]=[str(ROOT),str(ROOT/'py')]
from hwblocks_torch import load_torch
torch = load_torch('원본 DT와 VIN 모델 대조')
from types import SimpleNamespace
from reference.classic.dt_net_2d import dt_net_recall_2d
from reference.classic.vin_pytorch import VIN as OriginalVIN
from hwblocks_classic_nets import DeepThinking,VIN
torch.set_num_threads(2)
def check():
    records=[]
    for seed in (11,22,33):
        torch.manual_seed(seed)
        a=dt_net_recall_2d(width=16,in_channels=3).eval();b=DeepThinking().eval();b.load_state_dict(a.state_dict())
        for size in (8,12,16):
            for iters in (1,3,8):
                x=torch.randn(2,3,size,size)
                with torch.no_grad():u=a(x,iters);v=b(x,iters,all_outputs=True)
                error=float((u-v).abs().max());assert torch.equal(u,v),(seed,size,iters,error)
                records.append(dict(method='dt',seed=seed,size=size,iterations=iters,max_abs=error))
        a=OriginalVIN(SimpleNamespace(l_i=2,l_h=150,l_q=10)).eval();b=VIN().eval()
        with torch.no_grad():a.w.normal_(0,.05)
        b.load_state_dict(a.state_dict())
        for size in (8,12,16):
            for iters in (1,3,8):
                x=torch.randn(2,2,size,size);s=torch.tensor([0,size*size-1])
                with torch.no_grad():u=a(x,s//size,s%size,iters)[0];v=b(x,s,iters)
                error=float((u-v).abs().max());assert torch.equal(u,v),(seed,size,iters,error)
                records.append(dict(method='vin',seed=seed,size=size,iterations=iters,max_abs=error))
    result=dict(records=records,cases=len(records),mismatches=0,reference_sha256={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (ROOT/'reference/classic').glob('*.py')})
    (ROOT/'out/classic.source_check.json').write_text(json.dumps(result,indent=2)+'\n');print('source parity:',len(records),'cases, 0 mismatches')
    return result
if __name__=='__main__':check()
