"""남겨 둔 1-1 에서 x 칸(160px)마다 세계 모델(mid)이 고른 점프 길이의 후회를 본다. 사용: tools/mario_judge_mid_diag.py (out/mario_mid 에 자료와 wm_mid.npz 필요)"""
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
import numpy as np, mario_wm as W
O = ROOT / "out" / "mario_mid"
D=W.load_data([str(f) for f in sorted(O.glob('data_*.npz'))])
st=D["stage"][::10]
idx=np.nonzero(st=="1-1")[0]
rows=(idx[:,None]*10+np.arange(10)[None,:]).reshape(-1)
wm=W.WM.load(str(O/"wm_mid.npz"))
obs,h1,h2,dx,dead=W.rows_to_xy(D,wm.kind,rows)
x=W.build_x(obs,h1,h2,wm.mu,wm.sd); o=wm.forward(x)
sc=(o[:,0]*300-1000*W.hard_p(o[:,1]))
xs=D["flat"][rows][:,0]*3200
bins={}
for s in range(0,len(rows),10):
    blk=np.arange(s,s+10); d1=blk[h2[blk]<0]
    true=dx[d1]-1000*dead[d1]; pred=sc[d1]
    c=int(np.argmax(pred)); b=int(xs[s]//160*160)
    r=bins.setdefault(b,[0,0,0.0,0.0,0,0])
    r[0]+=1; r[1]+=int(c!=0); r[2]+=true.max()-true[c]; r[3]+=true.max()-true[0]; r[4]+=int(dead[d1].mean()>0); r[5]+=int(true.argmax()!=0)
print("x칸  상태수  심판이0아닌선택  평균후회  늘반사후회  일부후보죽음  최선이0아님")
for b in sorted(bins):
    r=bins[b]; print(b,r[0],r[1],"%.0f"%(r[2]/r[0]),"%.0f"%(r[3]/r[0]),r[4],r[5])
