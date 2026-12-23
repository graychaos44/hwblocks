#!/usr/bin/env python3
"""Closed-form least-squares connector: computation, not learning.
fit solves x_hat = A z + b in float64. to_circuit exports one affine layer plus the existing
exact-match adapter tail (threshold comparisons, first-max-wins one-hot selects, integer values,
clamps). Only existing part types are used. No new package."""
import os
for _k in ['OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS']: os.environ.setdefault(_k,'2')
import sys, json
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'py'))
import hwblocks_frozen as hF
from hwblocks_connect import numpy_circuit, actual_body

def fit(z, x, ridge=0.0):
    """Float64 closed form. Append a ones column to z and solve Z [A^T b^T]^T = x by lstsq.
    ridge>0 solves (Z^T Z + ridge*I with zero penalty on the bias column) W = Z^T x."""
    z=np.asarray(z,np.float64).reshape(-1,np.shape(z)[-1]); x=np.asarray(x,np.float64)
    Z=np.concatenate((z,np.ones((len(z),1))),1)
    X=x.reshape(len(z),-1)
    if ridge:
        p=np.ones(Z.shape[1]); p[-1]=0.0  # the appended bias column is never penalised
        W=np.linalg.solve(Z.T@Z+ridge*np.diag(p),Z.T@X)
    else:
        W,*_=np.linalg.lstsq(Z,X,rcond=None)
    return np.ascontiguousarray(W[:-1].T), np.ascontiguousarray(W[-1])

def to_circuit(A, b, scene, meta):
    """One affine layer x_hat = A z + b, then the quantisation tail: for v8 scenes the exact rules of
    hwblocks_connect.circuit (clamps, >= k-0.5 threshold picks, integer values, duel one-hot), for
    maze/sichuan the exact rules of hwblocks_frozen.quant (bit threshold, first-max-wins one-hot,
    floor(x+0.5) integers). Same part ops as the existing adapters only."""
    A=np.asarray(A,np.float64); b=np.asarray(b,np.float64).reshape(-1); n=A.shape[1]; d=A.shape[0]
    parts=[]; cells=[]
    for i in range(n):
        parts.append(dict(id=f'z{i}',op='source')); cells.append(dict(id=f'z{i}',name=f'z{i}',policy=1,min=-128,max=128,initial=0))
    src=[c['id'] for c in cells]
    raw=[]
    for i in range(d):
        ident=f'l0_{i}'
        parts.append(dict(id=ident,op='affine',terms=[[a,float(w)] for a,w in zip(src,A[i])],bias=float(b[i])))
        raw.append(ident)
    def add(op,**kw):
        ident='a'+str(len(parts)); parts.append(dict(id=ident,op=op,**kw)); return ident
    def num(v): return add('constant',value=v)
    def cmp(a,b_,r): return add('compare',a=a,b=b_,relation=r)
    def pick(c_,a,b_): return add('select',condition=c_,yes=a,no=b_)
    def first_max_wins(vs):  # torch argmax: the first maximum wins (existing strict '>' selects)
        best=vs[0]; pos=num(0)
        for i in range(1,len(vs)):
            c2=cmp(vs[i],best,'>'); pos=pick(c2,num(i),pos); best=pick(c2,vs[i],best)
        return pos
    def ints(v,lo,hi):  # adapter integer rounding with existing exact comparisons
        q=num(lo)
        for k in range(lo+1,hi+1): q=pick(cmp(v,num(k-0.5),'>='),num(k),q)
        return q
    out=[]
    if scene=='connect4':
        out=[ints(add('clamp',value=v,low=-1,high=1),-1,1) for v in raw]
    elif scene=='state':
        out=[ints(add('clamp',value=v,low=0,high=1 if i%2==0 else 16),0,1 if i%2==0 else 16) for i,v in enumerate(raw)]
    elif scene=='duel':
        out=[add('clamp',value=v,low=0,high=2 if i==5 else 1) for i,v in enumerate(raw)]
        pos=first_max_wins(raw[1:5])
        for i in range(4): out[i+1]=cmp(pos,num(i),'==')
    elif scene=='maze':  # frozen bit(): forward value (x >= 0.5); onehot(): first max wins
        for i,v in enumerate(raw):
            if i<64: out.append(cmp(add('clamp',value=v,low=0,high=1),num(0.5),'>='))
            else: out.append(None)
        for base in (64,128):
            pos=first_max_wins(raw[base:base+64])
            for i in range(64): out[base+i]=cmp(pos,num(i),'==')
    elif scene=='sichuan':  # frozen quant: floor(clamp(0,5) + 0.5)
        out=[ints(v,0,5) for v in (add('clamp',value=v,low=0,high=5) for v in raw)]
    else: raise ValueError(scene)
    c=dict(version=1,title='닫힌 꼴 연결 '+scene,parts=parts,cells=cells,
           outputs=[dict(name=f's{i}',value=v) for i,v in enumerate(out)]+[dict(name=f'raw{i}',value=v) for i,v in enumerate(raw)],
           learnedConnections=[meta])
    if scene=='maze': _maze_body(c)
    return c

class _Builder:
    """Appends existing circuit ops with a per-block memo."""
    def __init__(self,parts):
        self.parts=parts; self.n=len(parts); self.memo={}
    def add(self,op,**kw):
        ident='b'+str(self.n); self.n+=1; self.parts.append(dict(id=ident,op=op,**kw)); return ident
    def num(self,v):
        return self.memo.setdefault(('n',float(v)),self.add('constant',value=float(v)))
    def cmp(self,a,c,r):
        return self.memo.setdefault(('c',a,c,r),self.add('compare',a=a,b=c,relation=r))
    def cmp_new(self,a,c,r): return self.add('compare',a=a,b=c,relation=r)
    def aff(self,terms,bias=0.0):
        return self.memo.setdefault(('a',tuple(terms),float(bias)),self.add('affine',terms=[[i,float(w)] for i,w in terms],bias=float(bias)))
    def mul(self,a,c):  # both wires are 0/1: the existing gated-ReLU part is an exact AND
        return self.add('reglu',terms=[[a,1]],bias=0.0,gate=[[c,1]],gateBias=0.0)
    def or_(self,a,c):  # both wires are 0/1: the existing clamp over a sum is an exact OR
        return self.add('clamp',value=self.aff([(a,1),(c,1)]),low=0,high=1)
    def or_all(self,ws):
        w=ws[0]
        for o in ws[1:]: w=self.or_(w,o)
        return w

def _maze_body(c):
    """Circuit transcription of hwblocks_frozen.maze_scores on the quantised adapter outputs s0..s191
    (frozen scores run exactly on quantised inputs). Bit-audited against hF.scores by closed_run.
    Appends body_valid and body_dir0..3 outputs before the s/raw columns."""
    b=_Builder(c['parts'])
    q=[o['value'] for o in c['outputs'] if o['name'].startswith('s')]
    zero=b.num(0.0); one=b.num(1.0); sixtyfour=b.num(64.0)
    free=[b.aff([(q[i],-1)],1.0) for i in range(64)]  # frozen: free = 1 - wall bit (exact on 0/1 wires)
    s=[q[64+i] for i in range(64)]; t=[q[128+i] for i in range(64)]
    R=[[b.mul(t[i],free[i]) for i in range(64)]]  # frozen: reach = t*free
    for _ in range(64):  # frozen: reach = free * max(reach, neighbour max), 64 steps, out-of-board is 0
        cur=R[-1]; nxt=[]
        for i in range(64):
            nb=[cur[j] for j in (i-8,i+8,i-1,i+1) if 0<=j<64 and (abs(j-i)==8 or (abs(j-i)==1 and j//8==i//8))]
            nxt.append(b.mul(b.or_all([cur[i]]+nb) if nb else cur[i],free[i]))
        R.append(nxt)
    valid=b.cmp(b.aff([(b.mul(R[64][i],s[i]),1.0) for i in range(64)]),one,'>=')  # (reach*s).sum >= 1
    same=b.cmp(b.aff([(b.mul(s[i],t[i]),1.0) for i in range(64)]),one,'>=')  # (s*t).sum >= 1
    moving=b.mul(valid,b.aff([(same,-1)],1.0))  # frozen: moving = valid*(1-same)
    distance=[b.aff([(R[h][i],-1) for h in range(64)],64.0) for i in range(64)]  # 64 - sum_h R_h[i]
    # ds[d] = sum_i dist(neighbour_d(i)) * s_i, frozen NEIGH order up, down, left, right; off-board contributes 64*s_i.
    ds=[]
    for d in range(4):
        dr,dc=((-1,0),(1,0),(0,-1),(0,1))[d]; terms=[]
        for i in range(64):  # torch NEIGH semantics: valid only if both row and column stay on the board
            r,cc=divmod(i,8); j=(r+dr)*8+cc+dc
            if 0<=r+dr<8 and 0<=cc+dc<8: terms.append((b.mul(distance[j],s[i]),1.0))
            else: terms.append((s[i],64.0))
        ds.append(b.aff(terms))
    gt=[]; mn=[]  # frozen torch argmin with first-index priority: g_d = ds[d] < running min of earlier
    for d in range(4):
        if d==0: gt.append(b.num(1.0)); mn.append(ds[0]); continue
        gt.append(b.cmp_new(b.aff([(ds[d],-1),(mn[-1],1)],-0.5),zero,'>'))  # integers: min(previous) - ds[d] - 0.5 > 0 iff ds[d] < min(previous)
        mn.append(b.add('select',condition=gt[-1],yes=ds[d],no=mn[-1]))
    def neg(w): return b.aff([(w,-1)],1.0)
    body=[dict(name='body_valid',value=valid)]
    for d in range(4):  # argmin == d exactly when the strict drop first holds at d and never later
        parts_=[b.mul(moving,gt[d]) if d else moving]+[neg(gt[k]) for k in range(d+1,4)]
        w=parts_[0]
        for o in parts_[1:]: w=b.mul(w,o)
        body.append(dict(name=f'body_dir{d}',value=b.cmp(b.aff([(w,1.0)]),one,'>=')))
    c['outputs']=body+list(c['outputs'])

def _round_adapter(a):
    """The existing adapter integer rounding of hwblocks_connect.rounded: floor(x + 0.5)."""
    return np.floor(np.asarray(a,np.float64)+.5)

def quant_np(p,scene):
    """Numpy twin of the exact-match adapters: hwblocks_connect.adapt (v8 scenes) and
    hwblocks_frozen.quant (v10 scenes). Input p is float64 with the last axis = x dimension."""
    x=np.asarray(p,np.float64)
    if scene=='connect4': return _round_adapter(np.clip(x,-1,1))
    if scene=='state':
        q=np.zeros_like(x); q[...,0]=_round_adapter(np.clip(x[...,0],0,1)); q[...,1]=_round_adapter(np.clip(x[...,1],0,16)); return q
    if scene=='maze':
        q=np.zeros_like(x)
        q[:,:64]=(x[:,:64]>=.5)
        q[:,64:128]=np.arange(64)==np.argmax(x[:,64:128],1)[:,None]
        q[:,128:192]=np.arange(64)==np.argmax(x[:,128:192],1)[:,None]
        return q
    if scene=='sichuan': return np.floor(np.clip(x,0,5)+.5)
    q=np.zeros_like(x)
    k=np.argmax(x[...,1:5],-1)
    q[...,0]=np.clip(x[...,0],0,1)
    q[...,1:5]=np.arange(4)==k[...,None]
    q[...,5]=np.clip(x[...,5],0,2)
    q[...,6:8]=np.clip(x[...,6:8],0,1)
    return q

MAZE_NEIGH=np.array([[((r+dr)*8+c+dc) if 0<=r+dr<8 and 0<=c+dc<8 else 64 for dr,dc in [(-1,0),(1,0),(0,-1),(0,1)]] for r in range(8) for c in range(8)])

def maze_body_np(q):
    """Exact numpy transcription of hwblocks_frozen.maze_scores on quantised rows (n,192) -> (n,5)."""
    q=np.asarray(q,np.float64); free=1-q[:,:64]; s=q[:,64:128]; t=q[:,128:192]
    reach=t*free; history=[reach]
    for _ in range(64):
        pad=np.concatenate([reach,np.zeros((len(reach),1))],1)[:,MAZE_NEIGH]
        reach=free*np.maximum(reach,pad.max(-1))
        history.append(reach)
    distance=64-np.stack(history[:64]).sum(0)
    padded=np.concatenate([distance,np.full((len(distance),1),64.0)],1)
    ds=(padded[:,MAZE_NEIGH]*s[:,:,None]).sum(1)
    k=ds.argmin(1); valid=(reach*s).sum(1); same=(s*t).sum(1); moving=valid*(1-same)
    out=np.zeros((len(q),5)); out[:,0]=valid; out[np.arange(len(q)),k+1]+=moving
    return (out>0).astype(np.float32)

MAZE_AUDITED=set()

def maze_body_sampled(q,audit_key,audit_limit=192):
    """Bit-compares the numpy transcription against frozen's own torch scores on a leading sample, then
    uses the transcription for the rest (identical algebra, vectorised)."""
    import torch
    q=np.asarray(q,np.float32)
    if audit_key not in MAZE_AUDITED:
        with torch.no_grad():
            sc,valid=hF.scores(torch.tensor(q[:audit_limit]),'maze')
            head=hF.output_from_scores(sc,valid,'maze').numpy()
        assert np.array_equal(head,maze_body_np(q[:audit_limit]).astype(np.float32)),('maze algebra audit',audit_key)
        MAZE_AUDITED.add(audit_key)
    return maze_body_np(q)

def closed_metrics(scene,A,b,z,x,y,audit_key=None):
    """Closed-form metrics on z rows: full input recovery and the whole B output on quantised recovered
    inputs (real downstream circuits for v8 scenes, frozen's torch scores for maze/sichuan)."""
    import torch
    zi=np.asarray(z,np.float64).reshape(-1,np.shape(z)[-1]); x32=np.asarray(x,np.float32)
    p=(A@zi.T+b[:,None]).T.reshape(x32.shape)
    q=quant_np(p,scene).astype(np.float32)
    full=float(np.mean((q==x32).all(tuple(range(1,q.ndim)))))
    if scene=='maze':
        out=maze_body_sampled(q.reshape(-1,192),audit_key)
    elif scene=='sichuan':
        with torch.no_grad():
            sc,valid=hF.scores(torch.tensor(q.reshape(-1,20)),'sichuan')
            out=hF.output_from_scores(sc,valid,'sichuan').numpy()
    else:
        out=actual_body(scene,q if scene=='state' else q.reshape(-1,q.shape[-1]))
    out=np.asarray(out,np.float32).reshape(len(x32),-1)
    return dict(input_full=full,b_full=float(np.mean(out==np.asarray(y,np.float32).reshape(len(x32),-1))))

def _js_bit_compare(circuit_path,rows):
    """Numpy 회로와 자바스크립트 회로의 f32 출력 비트를 비교한다. 재귀 컴파일 스택 한계로 node가
    큰 회로를 거절하면 스택을 키워 별도 node 프로세스로 다시 비교한다. 값은 그대로, 평가만 시킨다."""
    import os, subprocess
    from hwblocks_connect import js_circuit
    rows=np.asarray(rows,np.float32).reshape(-1,np.shape(rows)[-1])
    saved=os.dup(2); dev=os.open(os.devnull,os.O_WRONLY); os.dup2(dev,2); os.close(dev)
    try:
        try:
            js=js_circuit(circuit_path,rows)
        except Exception:
            # node's default stack refuses the big maze circuit (Math.max spread in hwcore.compile)
            text="const H=require('./web/hwcore.js'),fs=require('fs');const c=JSON.parse(fs.readFileSync(process.argv[1]));const p=H.compile(c),r=H.createRunner(p);const out=JSON.parse(fs.readFileSync(process.argv[2])).map(x=>Object.values(r.step(x).outputs));console.log(JSON.stringify(out));"
            temp=ROOT/'out/learned.inputs.json'; temp.write_text(json.dumps(rows.tolist()))
            raw=subprocess.check_output(['node','--stack-size=65536','-e',text,str(circuit_path),str(temp)],cwd=ROOT,stderr=subprocess.STDOUT)
            js=np.asarray(json.loads(raw),np.float32)
    finally:
        os.dup2(saved,2); os.close(saved)
    return js

def closed_circuit_eval(scene,circuit_path,rows,shape,labels):
    """Run the exported circuit itself on all held-out rows: recovered inputs (s columns) against the
    true inputs, and B either by the real downstream circuit (v8) or the circuit's own body columns
    (maze, bit-checked against the audited algebra on every row). Python and JavaScript float32 output
    bits are compared on the same rows."""
    c=json.loads(Path(circuit_path).read_text())
    rows=np.asarray(rows,np.float32).reshape(-1,np.shape(rows)[-1])
    py=numpy_circuit(c,rows)
    js=_js_bit_compare(circuit_path,rows)
    if js.shape!=py.shape or int(np.sum(py.view(np.uint32)!=js.view(np.uint32))):
        raise AssertionError(('py/js bit mismatch',circuit_path))
    nb=5 if scene=='maze' else 0
    n=192 if scene=='maze' else shape[-1]
    recovered=py[:,nb:nb+n]
    inputs=np.asarray(labels[1],np.float32)
    y=np.asarray(labels[0],np.float32)
    if scene=='maze':
        assert np.array_equal(recovered,quant_np(recovered.astype(np.float64),'maze').astype(np.float32)),('maze circuit quant bits',)
        out=maze_body_np(recovered)
        if not np.array_equal(py[:,:5],out):
            bad=int(np.any(py[:,:5]!=out,1).sum()); raise AssertionError(('maze circuit body vs algebra',bad))
        out=py[:,:5]
    elif scene=='sichuan':
        import torch
        with torch.no_grad():
            sc,valid=hF.scores(torch.tensor(recovered),'sichuan')
            out=hF.output_from_scores(sc,valid,'sichuan').numpy()
    else:
        out=actual_body(scene,recovered.reshape(shape))
    out=np.asarray(out,np.float32).reshape(len(inputs),-1)
    return dict(b_full=float(np.mean(out==y.reshape(len(inputs),-1))),
                input_full=float(np.mean((recovered.reshape(inputs.shape)==inputs).all(tuple(range(1,inputs.ndim))))))
