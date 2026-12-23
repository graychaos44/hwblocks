#!/usr/bin/env python3
"""Closed-form connector sweep. Raw records only: connections/closed/results.jsonl plus one circuit per scene/seed/noise at full training data and ridge 0.
No summary or conclusion document is written here."""
import os
for _k in ['OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS']: os.environ.setdefault(_k,'2')
import sys, json, time, hashlib, argparse
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'py'))
import hwblocks_closed as C
from hwblocks_connect import make_data, mixing, encode, STORE as V8STORE
OUT=ROOT/'connections/closed'; RESULTS=OUT/'results.jsonl'
SEEDS=[11,22,33]; NOISES=[0.0,0.05,0.1]; SIZES=[16,32,64,128,256,512,'all']; RIDGES=[0.0,1e-3]
SCENES=['connect4','duel','state','maze','sichuan']

def dump(path,obj): Path(path).write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':'))+'\n')
def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def noise_label(noise): return str(noise).replace('.','p')
def pct(v): return round(v*100,4)

def load_cases():
    """scene -> x, y, train indices (train split, front cuts are taken in run), test indices. v8 uses the test mask, v10 uses split 2."""
    cases={}
    for scene,(x,y,test) in make_data().items():
        cases[scene]=dict(x=x,y=y,train=np.flatnonzero(~test),test=np.flatnonzero(test))
    for scene in ['maze','sichuan']:
        d=np.load(ROOT/f'connections/frozen/{scene}.data.npz')
        cases[scene]=dict(x=d['x'],y=d['y'],train=np.flatnonzero(d['split']==0),test=np.flatnonzero(d['split']==2))
    return cases

def w2_for(scene,seed,noise,cases):
    """W2 = stored v8/v10 W1 + default_rng(seed+1000).normal(0,noise) noise, exactly as in hwblocks_frozen and hwblocks_classic_connection."""
    d=cases[scene]['x'].shape[-1]
    if scene in ('connect4','duel','state'):
        w=np.load(V8STORE/f'{scene}_linear_input_{seed}.npz'); W1,b=mixing(d,'linear',seed)['W'],w['b']
        assert np.array_equal(W1,w['W']),(scene,seed,'stored W1 mismatch')
    else:
        base=C.hF.train_core(scene,seed,dict(np.load(ROOT/f'connections/frozen/{scene}.data.npz')))
        W1,b=base['W'],np.zeros(d,np.float32)
    W2=(W1+np.random.default_rng(seed+1000).normal(0,noise,(d,d)).astype(np.float32)).astype(np.float32)
    return W2,b

def circuit_path(scene,seed,noise): return OUT/f'{scene}_{seed}_{noise_label(noise)}.circuit.json'

def fit_and_metrics(scene,case,W2,bias,n,ridge,audit_key):
    x,y=case['x'],case['y']; tr,te=case['train'],case['test']
    z=encode(x,dict(W=W2,b=bias,kind='linear'))
    rows=tr if n=='all' else tr[:n]
    start=time.perf_counter()
    A,bb=C.fit(z[rows],x[rows],ridge)
    m=C.closed_metrics(scene,A,bb,z[te],x[te],y[te],audit_key=audit_key)
    return dict(z=z,A=A,b=bb,seconds=time.perf_counter()-start,
                input_full=pct(m['input_full']),b_full=pct(m['b_full']),metrics=m)

def run():
    OUT.mkdir(parents=True,exist_ok=True)
    assert not RESULTS.exists(),'Use a fresh directory; results.jsonl is append-only.'
    cases=load_cases()
    with RESULTS.open('x') as ledger:
        for si,scene in enumerate(SCENES):
            case=cases[scene]; x=case['x']
            for seed in SEEDS:
                for noise in NOISES:
                    W2,bias=w2_for(scene,seed,noise,cases)
                    for n_label in SIZES:
                        for ridge in RIDGES:
                            key=(n_label if n_label=='all' else int(n_label),ridge)
                            r=fit_and_metrics(scene,case,W2,bias,key[0],ridge,(scene,seed,noise))
                            rec=dict(scene=scene,seed=seed,noise=noise,
                                     train_boards=-1 if key[0]=='all' else key[0],ridge=ridge,
                                     test_input_full_pct=r['input_full'],test_b_full_match_pct=r['b_full'],
                                     seconds=round(r['seconds'],4),circuit=None,circuit_sha256=None)
                            if key==('all',0.0):
                                path=circuit_path(scene,seed,noise)
                                meta=dict(id=f'closed_{scene}_{seed}_{noise_label(noise)}',method='closed_form_least_squares',
                                          scene=scene,seed=seed,noise=noise,train_boards='all',ridge=0.0,
                                          test_input_full_pct=r['input_full'],test_b_full_match_pct=r['b_full'],
                                          fit_seconds=round(r['seconds'],4),
                                          shape=[int(r['A'].shape[1]),int(r['A'].shape[0])],
                                          parameters=int(r['A'].size+r['b'].size))
                                dump(path,C.to_circuit(r['A'],r['b'],scene,meta))
                                got=C.closed_circuit_eval(scene,path,r['z'][case['test']],x[case['test']].shape,[case['y'][case['test']],x[case['test']]])
                                rec['circuit']=str(path.relative_to(ROOT)); rec['circuit_sha256']=sha(path)
                                rec['circuit_test_input_full_pct']=pct(got['input_full']); rec['circuit_test_b_full_match_pct']=pct(got['b_full'])
                            ledger.write(json.dumps(rec,ensure_ascii=False)+'\n'); ledger.flush()
                            print(rec['scene'],seed,noise,key[0],ridge,rec['test_input_full_pct'],rec['test_b_full_match_pct'],flush=True)
    print('records:',sum(1 for _ in RESULTS.open()))

def check():
    cases=load_cases(); problems=[]; n=0
    for line in RESULTS.read_text().splitlines():
        rec=json.loads(line); n+=1; scene=rec['scene']
        case=cases[scene]; x=case['x']
        W2,bias=w2_for(scene,rec['seed'],rec['noise'],cases)
        r=fit_and_metrics(scene,case,W2,bias,'all' if rec['train_boards']==-1 else rec['train_boards'],rec['ridge'],('check',scene,rec['seed'],rec['noise']))
        for key,new in [('test_input_full_pct',r['input_full']),('test_b_full_match_pct',r['b_full'])]:
            if abs(new-rec[key])>1e-9: problems.append((rec['scene'],rec['seed'],rec['noise'],rec['train_boards'],rec['ridge'],key,rec[key],new))
        if rec['circuit']:
            path=ROOT/rec['circuit']
            if sha(path)!=rec['circuit_sha256']: problems.append((scene,rec['seed'],rec['noise'],'circuit sha256'))
            try:
                got=C.closed_circuit_eval(scene,path,r['z'][case['test']],x[case['test']].shape,[case['y'][case['test']],x[case['test']]])
            except Exception as exc:
                problems.append((scene,rec['seed'],rec['noise'],'circuit eval',repr(exc))); continue
            if abs(pct(got['b_full'])-rec['circuit_test_b_full_match_pct'])>1e-9: problems.append((scene,rec['seed'],rec['noise'],'circuit b_full',rec['circuit_test_b_full_match_pct'],pct(got['b_full'])))
            if abs(pct(got['input_full'])-rec['circuit_test_input_full_pct'])>1e-9: problems.append((scene,rec['seed'],rec['noise'],'circuit input_full'))
    circuits=sorted(OUT.glob('*.circuit.json'))
    if len(circuits)!=len(SCENES)*len(SEEDS)*len(NOISES): problems.append(('circuit count',len(circuits)))
    print('checked records:',n,'circuits:',len(circuits),'problems:',len(problems))
    for p in problems[:20]: print('PROBLEM',p,flush=True)
    if problems: sys.exit(1)

if __name__=='__main__':
    ap=argparse.ArgumentParser(); ap.add_argument('cmd',choices=['run','check'])
    args=ap.parse_args()
    {'run':run,'check':check}[args.cmd]()
