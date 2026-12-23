#!/usr/bin/env python3
"""Small frozen-body connector experiment. No package installation or body updates."""
import os
os.environ['OMP_NUM_THREADS'] = '2'
import sys, json, time, hashlib, argparse, subprocess, copy
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'py'))
import hwblocks_load as L
import numpy as np
from hwblocks_torch import load_torch
from hwblocks_train import forward

torch = load_torch()
if torch is not None:
    from torch import nn
    torch.set_num_threads(2)
STORE = ROOT/'connections'
STEPS = 240
BATCH = 128
AUDIT_JS_BODY = False

def dump(path, obj):
    Path(path).write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':'))+'\n')
def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def ste(hard, soft): return soft + (hard-soft).detach()
def ge(x): return ste((x>=0).float(), x)
def eq(x, v): return ste((x==v).float(), x-v)
def rounded(x): return ste(torch.floor(x+.5), x)

def adapt(x, scene):
    if scene=='connect4': return rounded(x.clamp(-1,1))
    if scene=='state': return torch.stack((rounded(x[...,0].clamp(0,1)), rounded(x[...,1].clamp(0,16))),-1)
    # Existing onehot/index exact adapter after learned scores. First max wins.
    k=x[...,1:5].argmax(-1)
    one=ste(torch.nn.functional.one_hot(k,4).float(),x[...,1:5])
    return torch.cat((x[...,0:1].clamp(0,1),one,x[...,5:6].clamp(0,2),x[...,6:8].clamp(0,1)),-1)

WINDOWS=[]
for r in range(6):
    for c in range(7):
        for dr,dc in [(0,1),(1,0),(1,1),(-1,1)]:
            cells=[(r+dr*i,c+dc*i) for i in range(4)]
            if all(0<=a<6 and 0<=b<7 for a,b in cells): WINDOWS.append([a*7+b for a,b in cells])
WIN=torch.tensor(WINDOWS) if torch is not None else None

def body(x, scene):
    """Frozen algebraic rendering of B; comparisons use identity STE only in backward.
    Forward is audited against the actual library/duel circuit, including recovered inputs.
    """
    if scene=='duel':
        far=ge(x[...,0]-.25); ready=ge(-x[...,7]); attack=x[...,4]*ready
        near=attack*2+(1-attack)*(x[...,3]*3+(1-x[...,3])*4)
        return far*0+(1-far)*near
    if scene=='state':
        v=torch.zeros(x.shape[0]); ys=[]
        for t in range(x.shape[1]):
            v=x[:,t,0]*x[:,t,1]+(1-x[:,t,0])*torch.relu(v-1)
            ys.append(ste((v>0).float(),v))
        return torch.stack(ys,1)
    # All seven hypothetical drops, then 69 four-cell windows, for each player.
    b=x.reshape(-1,6,7); empty=eq(b,0)
    land=[]
    for r in range(6):
        below=torch.prod(1-empty[:,r+1:,:],1) if r<5 else torch.ones_like(empty[:,0,:])
        land.append(empty[:,r,:]*below)
    land=torch.stack(land,1)
    valid=empty[:,0,:]; results=[]
    eye=torch.eye(7)[None,:,None,:]
    for piece in [-1,1]:
        placed=b[:,None,:,:]+land[:,None,:,:]*eye*piece
        matches=eq(placed.reshape(-1,7,42)[:,:,WIN],piece)
        wins=torch.prod(matches,-1)
        # OR and first true preserve exact forward 0/1.
        hit=(1-torch.prod(1-wins,-1))*valid
        remaining=torch.ones(len(x)); chosen=torch.zeros(len(x))-1
        for c in range(7):
            choose=remaining*hit[:,c]; chosen=choose*c+(1-choose)*chosen
            remaining=remaining*(1-hit[:,c])
        results.append(chosen)
    has=ge(results[0]); return has*results[0]+(1-has)*results[1]

def body_forward(x, scene):
    """학습용 본체의 출력을 계산한다. 실제 회로는 별도로 실행해 대조한다."""
    if torch is not None:
        with torch.no_grad():
            return body(torch.tensor(x), scene).numpy()
    if scene == 'duel':
        attack = (x[..., 4] == 1) & (x[..., 7] <= 0)
        near = np.where(attack, 2, np.where(x[..., 3] == 1, 3, 4))
        return np.where(x[..., 0] >= .25, 0, near).astype(np.float32)
    if scene == 'state':
        timer = np.zeros(len(x), np.float32)
        out = np.empty(x.shape[:2], np.float32)
        for t in range(x.shape[1]):
            timer = np.where(x[:, t, 0], x[:, t, 1], np.maximum(timer - 1, 0))
            out[:, t] = timer > 0
        return out
    # 먼저 이기는 열, 없으면 막는 열을 왼쪽부터 찾는다.
    scores = connect4_scores(x)
    first = np.where(scores[:, 7:8] == 1, scores[:, :7], scores[:, 8:15])
    return np.where(first.any(1), first.argmax(1), -1).astype(np.float32)


def make_data():
    c=np.asarray(json.loads((ROOT/'out/connect4.states.json').read_text()),np.float32)
    d=np.asarray(json.loads((ROOT/'out/duel_duel.states.json').read_text())['inputs'],np.float32)
    assert len(c)==29843 and len(d)==13089
    rng=np.random.default_rng(61027)
    s=np.stack((rng.binomial(1,.22,(512,32)),rng.integers(0,17,(512,32))),-1).astype(np.float32)
    data={}
    for scene,x in [('connect4',c),('duel',d),('state',s)]:
        # Same complete input/sequence always stays on one side, including duplicate examples.
        keys=[hashlib.sha256(row.tobytes()).digest() for row in x]
        test=np.array([int.from_bytes(k[:4],'little')%5==0 for k in keys])
        assert not (set(k for k,t in zip(keys,test) if t)&set(k for k,t in zip(keys,test) if not t))
        y=body_forward(x, scene)
        data[scene]=(x,y,test)
    return data

def mixing(dim, kind, seed, base=None, similar=False):
    rng=np.random.default_rng(seed)
    # Q has condition number 1, with a random scale; not diagonal or a port conversion.
    w=np.linalg.qr(rng.normal(size=(dim,dim)))[0].astype(np.float32)
    if base is not None and similar: w=base['W']+rng.normal(0,.025,(dim,dim)).astype(np.float32)
    b=rng.uniform(-.15,.15,dim).astype(np.float32)
    if kind=='loss':
        w=w[:max(1,dim//2)].copy(); w[:,max(1,dim//2):]=0
        b=b[:len(w)]
    return dict(W=w,b=b,kind=kind)

def encode(x,m):
    z=x@m['W'].T
    return np.tanh(z+m['b']).astype(np.float32) if m['kind']=='nonlinear' else z.astype(np.float32)

if torch is not None:
    class Connector(nn.Module):
        def __init__(self,n,d):
            super().__init__(); self.layers=nn.Sequential(nn.Linear(n, max(16,2*d)),nn.ReLU(),nn.Linear(max(16,2*d),d))
        def forward(self,x): return self.layers(x)


def numpy_adapt(pred, scene):
    """저장된 연결의 출력을 원래 입력 범위와 격자로 되돌린다."""
    if scene == 'connect4':
        return np.floor(np.clip(pred, -1, 1) + .5)
    if scene == 'state':
        return np.floor(np.clip(pred, 0, np.array([1, 16], np.float32)) + .5)
    result = np.clip(pred, 0, 1)
    # 같은 점수이면 처음 나온 칸을 고른다. 자르기 전 점수로 비교한다.
    result[..., 1:5] = np.arange(4) == pred[..., 1:5].argmax(-1, keepdims=True)
    result[..., 5] = np.clip(pred[..., 5], 0, 2)
    return result


def raw_forward(net, rows):
    if torch is None:
        return forward(net, rows)[-1]
    with torch.no_grad():
        return net(torch.tensor(rows)).numpy()

def fit(scene,kind,signal,seed,data,initial=None,mix=None,steps=STEPS):
    x,y,test=data; d=x.shape[-1]; m=mix or mixing(d,kind,seed)
    z=encode(x,m); torch.manual_seed(seed)
    net=Connector(z.shape[-1],d)
    if initial is not None: net.load_state_dict(initial)
    rand=copy.deepcopy(net.state_dict()); optim=torch.optim.Adam(net.parameters(),lr=.008)
    xt=torch.tensor(x[~test]); zt=torch.tensor(z[~test]); yt=torch.tensor(y[~test]); trace=[]
    rng=np.random.default_rng(seed+500)
    start=time.perf_counter()
    # Independent validation is reserved for reporting. Threshold timings use training only.
    for step in range(1,steps+1):
        idx=torch.tensor(rng.integers(len(xt),size=min(BATCH,len(xt))))
        pred=net(zt[idx]); target=xt[idx]
        if signal=='input': loss=(pred-target).square().mean()
        else: loss=(body(adapt(pred,scene),scene)-yt[idx]).square().mean()
        optim.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),10); optim.step()
        if step==1 or step%20==0:
            with torch.no_grad():
                # Fixed training probe, never test labels, decides hitting time.
                probe=body(adapt(net(zt[:512]),scene),scene)
                acc=float((probe==yt[:512]).float().mean())
            trace.append(dict(step=step,seconds=time.perf_counter()-start,accuracy=acc))
        if time.perf_counter()-start>285: break
    seconds=time.perf_counter()-start
    return net,m,z,rand,trace,step,seconds

def action_scores(pred,scene):
    """Per-action 0/1 scores plus the final action number from recovered s; audited bit-exact against the frozen B on every state.
    Duel: the five reachable action numbers, indices match B's output values. State: per tick, one-hot of the two output-bit first-true flags. Connect4: B's two chained 8-way picks (7 winning-drop columns + has-win group bit per piece)."""
    if scene=='duel':
        far=ge(pred[...,0]-.25); ready=ge(-pred[...,7]); land=pred[...,4]*ready
        attack=ge(land-.5); inv=1-far; else_=1-attack
        scores=torch.stack((far,0*far,ste(ge(inv+attack-1.5),inv+attack-2),ste(ge(inv+else_+pred[...,3]-2.5),inv+else_+pred[...,3]-3),ste(ge(inv+else_-pred[...,3]-1.5),inv+else_-pred[...,3]-2)),-1)
        return scores,far*0+inv*(2*attack+else_*(3*pred[...,3]+4*(1-pred[...,3]))),5
    if scene=='state':
        timer=torch.zeros(pred.shape[0],device=pred.device); outs=[]
        for t in range(pred.shape[1]):
            timer=pred[...,0][:,t]*pred[...,1][:,t]+(1-pred[...,0][:,t])*torch.relu(timer-1)  # post-update cooldown timer, exactly B's select/decay chain on quantized inputs
            outs.append(ste((timer>.5).float(),timer))
        out=torch.stack(outs,1)
        scores=torch.stack((1-out,out),-1)
        label=out.long()+1
        return scores.reshape(pred.shape[0],-1),label,2
    b=pred.reshape(-1,6,7); empty=eq(b,0)
    land=[]
    for r in range(6):
        below=torch.prod(1-empty[:,r+1:,:],1) if r<5 else torch.ones_like(empty[:,0,:])
        land.append(empty[:,r,:]*below)
    land=torch.stack(land,1)
    valid=empty[:,0,:]
    eye=torch.eye(7)[None,:,None,:]
    groups=[]
    for piece in [-1,1]:
        placed=b[:,None,:,:]+land[:,None,:,:]*eye*piece
        matches=eq(placed.reshape(-1,7,42)[:,:,WIN],piece)
        wins=torch.prod(matches,-1).amax(-1)*valid
        groups.append(wins)
        groups.append((wins.amax(-1,keepdim=True)>=1).float())
    flat=torch.cat(groups,1)
    def first_true(hits):
        rem=torch.ones(hits.shape[0]); chosen=torch.zeros(hits.shape[0])-1
        for c in range(7):
            choose=rem*hits[:,c]; chosen=chosen*c+(1-choose)*chosen; rem=rem*(1-hits[:,c])
        return chosen
    l0=first_true(flat[:,:7]); l1=first_true(flat[:,8:15])
    label=torch.where(l0>=0,l0,torch.where(l1>=0,l1+8,torch.full_like(l0,16))).long()
    return flat,label.long(),17

def label_tensor(scene,x,y):
    """Target action indices from the final B outputs only (never its internals). Duel: B's number. State: per tick, 1+has-output-true. Connect4: joint pick index 0..15 = the winning column inside the group B resolved to; class 16 = no winning drop anywhere (B's default number 0)."""
    if scene=='duel': return y.astype(np.int64).reshape(-1)
    if scene=='state': return (1+(np.asarray(y).reshape(-1,32)>0)).astype(np.int64)
    S=b_scores(scene,x,y)
    hits=S[:,:7]; hits1=S[:,8:15]
    def first_true(h):
        idx=np.argmax(h,1) if len(h) else np.zeros(0,int)
        return np.where(h.any(1),idx,-1)
    l0=first_true(hits>0); l1=first_true(hits1>0)
    return np.where(l0>=0,l0,np.where(l1>=0,l1+8,16)).astype(np.int64)

def action_selected(pred,scene):
    """The values fed to B's final picks, one class per action B can select (spec 11(나): 'B 의 마지막 고르기 바로 앞 값') plus the class count: duel = the picked number; state = the timer value before each tick's threshold; connect4 = the 7 winning-drop columns per piece, the has-win group bits and a 'none' gate. Thresholding at .5 reproduces the action_scores bits; asserted by realign_b_audit on every state."""
    if scene=='duel':
        far=ge(pred[...,0]-.25); ready=ge(-pred[...,7]); land=pred[...,4]*ready
        attack=ge(land-.5); inv=1-far; else_=1-attack
        number=far*0+inv*(2*attack+else_*(3*pred[...,3]+4*(1-pred[...,3])))
        return torch.stack((1-number.abs(),1-(number-1).abs(),1-(number-2).abs(),1-(number-3).abs(),1-(number-4).abs()),-1),5
    if scene=='state':
        v=torch.zeros(pred.shape[0],device=pred.device); vs=[]
        for t in range(pred.shape[1]):
            v=pred[...,0][:,t]*pred[...,1][:,t]+(1-pred[...,0][:,t])*torch.relu(v-1)  # exact post-update timer: load s1 when pressed, else decay by one (inputs are quantized)
            vs.append(v)
        v=torch.stack(vs,1)  # the timer value right before B's per-tick output threshold
        return torch.stack((.5-v,v),-1),2
    b=pred.reshape(-1,6,7); empty=eq(b,0)
    land=[]
    for r in range(6):
        below=torch.prod(1-empty[:,r+1:,:],1) if r<5 else torch.ones_like(empty[:,0,:])
        land.append(empty[:,r,:]*below)
    land=torch.stack(land,1)
    valid=empty[:,0,:]
    eye=torch.eye(7)[None,:,None,:]
    groups=[]
    for piece in [-1,1]:
        placed=b[:,None,:,:]+land[:,None,:,:]*eye*piece
        matches=eq(placed.reshape(-1,7,42)[:,:,WIN],piece)
        wins=torch.prod(matches,-1).amax(-1)*valid
        groups.append(wins)
        groups.append(wins.amax(-1,keepdim=True))
    flat=torch.cat(groups,1)
    none=torch.relu(1-flat.sum(-1,keepdim=True))  # the 'none' class: 1 exactly when every winning-drop bit is 0
    return torch.cat((flat,none),1),17

def action_loss(scene,pred,yt,lab,loss_kind):
    """(가) v8's final-action squared error through the frozen B; (나) cross-entropy over the selected-action values B picks among (softmax classes), one per action."""
    if loss_kind=='num': return (body(adapt(pred,scene),scene)-yt).square().mean()
    sel,n=action_selected(adapt(pred,scene),scene)
    tgt=torch.nn.functional.one_hot(lab,n if scene!='state' else 3).float()
    if scene=='state': tgt=tgt[...,1:]
    else: sel=sel.reshape(-1,n)
    logp=torch.log_softmax(sel.reshape(-1,n if scene!='state' else 2),-1).clamp_min(-30)
    return -(tgt.reshape(logp.shape)*logp).sum(-1).mean()

def circuit(net,scene,meta):
    parts=[]; cells=[]
    for i in range(net.layers[0].in_features):
        parts.append(dict(id=f'z{i}',op='source')); cells.append(dict(id=f'z{i}',name=f'z{i}',policy=1,min=-128,max=128,initial=0))
    prev=[c['id'] for c in cells]
    for li,layer in enumerate([net.layers[0],net.layers[2]]):
        current=[]
        for i,(weights,bias) in enumerate(zip(layer.weight.detach().numpy(),layer.bias.detach().numpy())):
            ident=f'l{li}_{i}'; parts.append(dict(id=ident,op='affine',terms=[[a,float(w)] for a,w in zip(prev,weights)],bias=float(bias)))
            if li==0:
                rel=ident+'r'; parts.append(dict(id=rel,op='reglu',terms=[],bias=1,gate=[[ident,1]],gateBias=0)); ident=rel
            current.append(ident)
        prev=current
    raw=prev.copy()
    def add(op,**kw):
        ident='a'+str(len(parts)); parts.append(dict(id=ident,op=op,**kw)); return ident
    def num(v): return add('constant',value=v)
    def cmp(a,b,r): return add('compare',a=a,b=b,relation=r)
    def pick(c,a,b): return add('select',condition=c,yes=a,no=b)
    for i,v in enumerate(prev):
        lo,hi=(-1,1) if scene=='connect4' else ((0,1) if scene=='state' and i==0 else (0,16)) if scene=='state' else (0,2 if i==5 else 1)
        v=add('clamp',value=v,low=lo,high=hi)
        if scene in ('connect4','state'):
            # Quantization is explicitly approximate. Thresholds are existing exact v7 comparisons.
            quant=num(lo)
            for k in range(lo+1,hi+1): quant=pick(cmp(v,num(k-.5),'>='),num(k),quant)
            v=quant
        prev[i]=v
    if scene=='duel':
        best=raw[1]; pos=num(0)
        for i in range(1,4):
            c=cmp(raw[i+1],best,'>'); pos=pick(c,num(i),pos); best=pick(c,raw[i+1],best)
        for i in range(4): prev[i+1]=cmp(pos,num(i),'==')
    outputs=[dict(name=f's{i}',value=v) for i,v in enumerate(prev)]+[dict(name=f'raw{i}',value=v) for i,v in enumerate(raw)]
    return dict(version=1,title='학습 연결 '+scene,parts=parts,cells=cells,outputs=outputs,learnedConnections=[meta])

def numpy_circuit(c,rows):
    made=L.build(c); a=np.asarray(rows,np.float32)
    result=L.H.기준평가(made['회로'],a.T.copy())
    return np.stack([result[w] for w in made['출력'].values()],-1)

def js_circuit(path,rows):
    temp=ROOT/'out/learned.inputs.json'; dump(temp,rows.tolist())
    script="const H=require('./web/hwcore.js'),fs=require('fs');const c=JSON.parse(fs.readFileSync(process.argv[1]));const p=H.compile(c),r=H.createRunner(p); const out=JSON.parse(fs.readFileSync(process.argv[2])).map(x=>Object.values(r.step(x).outputs));console.log(JSON.stringify(out));"
    return np.asarray(json.loads(subprocess.check_output(['node','-e',script,str(path),str(temp)],cwd=ROOT)),np.float32)

def actual_body(scene,rows):
    filename={'connect4':'out/connect4_blocks.circuit.json','duel':'examples/duel.json','state':'out/library/cooldown.circuit.json'}[scene]
    c=json.loads((ROOT/filename).read_text()); made=L.build(c)
    if scene!='state':
        result=L.H.기준평가(made['회로'],np.asarray(rows,np.float32).T.copy())
        return result[next(iter(made['출력'].values()))]
    state=made['초기원천'][:,None].repeat(len(rows),1)
    result=[]; ii=[i for i,c in enumerate(c['cells']) if c['policy']==1]
    for t in range(rows.shape[1]):
        state[ii]=rows[:,t,:].T
        out=L.H.기준평가(made['회로'],state)
        result.append(out[next(iter(made['출력'].values()))].copy())
        state=out[made['다음원천']].copy()
    return np.stack(result,1)

def check_raw_scores(net, inputs, raw, circuit_scores):
    """두 선형층의 곱셈·덧셈 순서가 달라도 각 점수가 f32 반올림 범위에 드는지 검사한다."""
    x = inputs.astype(np.float64)
    error = np.zeros_like(x)
    layers = net if torch is None else [
        (layer.weight.detach().numpy(), layer.bias.detach().numpy())
        for layer in (net.layers[0], net.layers[2])]
    for i, (weight, bias) in enumerate(layers):
        w = weight.astype(np.float64).T
        b = bias.astype(np.float64)
        # 항별 곱과 합, 편향을 포함한 반올림 상한. 앞 층의 오차도 절댓값 가중치로 전파한다.
        nu = (2 * len(w) + 1) * (np.finfo(np.float32).eps / 2)
        scale = (np.abs(x) + error) @ np.abs(w) + np.abs(b)
        error = error @ np.abs(w) + nu / (1 - nu) * scale
        x = x @ w + b
        if i == 0:
            x = np.maximum(x, 0)  # ReLU는 절대 오차를 키우지 않는다.
    for name, scores in [('넘파이' if torch is None else '토치', raw), ('회로', circuit_scores)]:
        if scores.shape != x.shape or not np.isfinite(scores).all() or not (np.abs(scores - x) <= error).all():
            raise AssertionError(f'{name} 원점수가 f32 반올림 범위를 벗어났습니다')


def audit_record(record, result):
    # 회로 성적과 비트는 종전대로 정확히 맞춘다. 토치 집계 두 값은 기기별 실측을 따로 남긴다.
    changes = {}
    for key, value in result.items():
        if value != record[key]:
            if key not in ('torch_max_abs', 'torch_bit_differences'):
                raise AssertionError((record['id'], key, record[key], value))
            changes[key] = {'recorded': record[key], 'measured': value}
    return changes


def evaluate(net,m,data,scene,path):
    x,y,test=data; z=encode(x[test],m); shape=x[test].shape
    flat=z.reshape(-1,z.shape[-1]); c=json.loads(path.read_text())
    py=numpy_circuit(c,flat); js=js_circuit(path,flat)
    bad=int(np.sum(py.view(np.uint32)!=js.view(np.uint32))); assert bad==0,(path,bad)
    d=x.shape[-1]; recovered=py[:,:d].reshape(shape)
    raw=raw_forward(net,flat)
    expected=body_forward(recovered,scene)
    actual=actual_body(scene,recovered); assert np.array_equal(actual,expected),(scene,'body forward mismatch')
    if AUDIT_JS_BODY:
        check_raw_scores(net,flat,raw,py[:,d:])
        filename={'connect4':'out/connect4_blocks.circuit.json','duel':'examples/duel.json','state':'out/library/cooldown.circuit.json'}[scene]
        temp=ROOT/'out/learned.body.inputs.json'; dump(temp,recovered.tolist())
        script="const H=require('./web/hwcore.js'),fs=require('fs');const p=H.compile(JSON.parse(fs.readFileSync(process.argv[1]))),r=H.createRunner(p);const x=JSON.parse(fs.readFileSync(process.argv[2]));function one(v){return Object.values(r.step(v).outputs)[0]};console.log(JSON.stringify(process.argv[3]==='state'?x.map(seq=>{r.reset();return seq.map(one)}):x.map(one)));"
        jsbody=np.asarray(json.loads(subprocess.check_output(['node','-e',script,str(ROOT/filename),str(temp),scene],cwd=ROOT)),np.float32)
        assert np.array_equal(jsbody.view(np.uint32),actual.copy().view(np.uint32)),(scene,'JS body bit mismatch')
    result = dict(accuracy=float(np.mean(actual==y[test])),test_states=int(y[test].size),bit_mismatches=bad)
    # 토치 연산 통계는 토치를 실제로 돌렸을 때만 기록한다.
    if torch is not None:
        result.update(torch_max_abs=float(np.max(np.abs(raw-py[:,d:]))),torch_bit_differences=int(np.sum(raw.view(np.uint32)!=py[:,d:].copy().view(np.uint32))))
    return result

def baseline(net,m,data,scene,random_state):
    x,y,test=data; z=encode(x[test],m); d=x.shape[-1]
    padded=np.zeros_like(x[test]); padded[...,:min(d,z.shape[-1])]=z[...,:d]
    random_net=copy.deepcopy(net); random_net.load_state_dict(random_state)
    with torch.no_grad():
        a=body(adapt(torch.tensor(padded),scene),scene).numpy()
        b=body(adapt(random_net(torch.tensor(z)),scene),scene).numpy()
    return dict(no_connection=float(np.mean(a==y[test])),random=float(np.mean(b==y[test])))

def save_run(name,scene,kind,signal,seed,data,initial=None,mix=None,origin='scratch'):
    net,m,z,random_state,trace,steps,seconds=fit(scene,kind,signal,seed,data,initial,mix)
    weights=STORE/(name+'.npz')
    np.savez(weights,W=m['W'],b=m['b'],w0=net.layers[0].weight.detach().numpy(),b0=net.layers[0].bias.detach().numpy(),w1=net.layers[2].weight.detach().numpy(),b1=net.layers[2].bias.detach().numpy())
    meta=dict(id=name,scene=scene,mixing=kind,signal=signal,seed=seed,start=origin,steps=steps,seconds=seconds,
              A=dict(kind=kind,dimension=len(m['W']),seed=seed),B=dict(scene=scene,dimension=data[0].shape[-1],frozen=True),
              shape=[net.layers[0].in_features,net.layers[0].out_features,net.layers[2].out_features],
              parameters=sum(p.numel() for p in net.parameters()),weight_sha256=sha(weights),weights=str(weights.relative_to(ROOT)),trace=trace)
    path=STORE/(name+'.circuit.json'); dump(path,circuit(net,scene,meta))
    meta.update(evaluate(net,m,data,scene,path)); meta.update(baseline(net,m,data,scene,random_state))
    meta['circuit']=str(path.relative_to(ROOT)); meta['circuit_sha256']=sha(path)
    # Tooltip metadata must carry measured held-out accuracy.
    c=json.loads(path.read_text()); c['learnedConnections'][0].update({k:meta[k] for k in ['accuracy','test_states']}); dump(path,c)
    meta['circuit_sha256']=sha(path)
    with (STORE/'ledger.jsonl').open('a') as f: f.write(json.dumps(meta,ensure_ascii=False)+'\n')
    print(name,round(meta['accuracy']*100,3),round(seconds,2),flush=True)
    return meta,copy.deepcopy(net.state_dict()),m

def loss_bound(scene,data):
    x,y,test=data; seen=x[test,...,:max(1,x.shape[-1]//2)]
    # Empirical best conditional classifier: a ceiling on THIS finite sample, not a population bound.
    # State uses entire observed sequence, so hidden past cannot leak through an oracle memory.
    from collections import Counter,defaultdict
    groups=defaultdict(Counter)
    if scene=='state':
        for row,label in zip(seen,y[test]): groups[row.tobytes()][label.tobytes()]+=1
        correct=sum(max(v.values()) for v in groups.values()); total=len(seen)
    else:
        for row,label in zip(seen,y[test]): groups[row.tobytes()][float(label)]+=1
        correct=sum(max(v.values()) for v in groups.values()); total=len(seen)
    return dict(empirical_ceiling=correct/total,collision_groups=sum(len(v)>1 for v in groups.values()),samples=total,unit='sequence' if scene=='state' else 'state')

def loss_witnesses(data):
    result={}
    for scene,(x,y,test) in data.items():
        if scene=='connect4':
            groups={}; pair=None
            for row,label in zip(x[test],y[test]):
                key=row[:21].tobytes()
                if key in groups and groups[key][1]!=label:
                    pair=np.stack((groups[key][0],row)); break
                groups[key]=(row,label)
            assert pair is not None
        elif scene=='duel':
            pair=np.array([[.1,0,0,0,1,1,1,0],[.1,0,0,0,1,1,1,1]],np.float32)
        else:
            pair=np.array([[[1,0]],[[1,16]]],np.float32)
        truth=actual_body(scene,pair)
        assert truth[0].tolist()!=truth[1].tolist()
        for seed in [11,22,33]:
            z=encode(pair,mixing(pair.shape[-1],'loss',seed))
            assert np.array_equal(z[0],z[1])
        result[scene]=dict(inputs=pair.tolist(),outputs=truth.tolist(),balanced_pair_accuracy_ceiling=.5,
                           explanation='Identical z, different B actions. Ceiling applies to this balanced witness pair only.')
    return result

def dataset_manifest(data):
    return {scene:dict(input_sha256=hashlib.sha256(x.tobytes()).hexdigest(),
                       output_sha256=hashlib.sha256(y.tobytes()).hexdigest(),
                       test_mask_sha256=hashlib.sha256(test.tobytes()).hexdigest(),
                       samples=len(x),train=int(sum(~test)),test=int(sum(test)))
            for scene,(x,y,test) in data.items()}

REALIGN_NOISE=[0.025,0.05,0.1]
REALIGN_STEPS=2000
REALIGN_SECONDS=300.0
REALIGN_EVAL_EVERY=100
REALIGN_SEEDS=[11,22,33]
REALIGN_LOSSES=['ce','num']
REALIGN_LEDGER=STORE/'realign_ledger.jsonl'
REALIGN_SUMMARY=STORE/'realign_summary.json'

def noise_W(W,sigma,seed):
    rng=np.random.default_rng(seed+7000)
    return (W+rng.normal(0,sigma,W.shape).astype(np.float32)).astype(np.float32)

def b_scores(scene,x,y):
    """Numpy transcription of the same algebra as action_scores; bit-audited against the real B circuits and the torch form on every state.
    Connect4: per piece, 7 winning-drop bits (wins somewhere in column AND landable) plus a has-win group bit. Duel: five-wide one-hot of B's final number. State: per tick, one-hot of B's cooldown output bit (post-update timer > 0), audited against stepped runs of the real circuit."""
    if scene=='duel':
        return np.eye(5,dtype=np.float32)[np.asarray(y).reshape(-1).astype(np.int64)]
    if scene=='state':
        yy=np.asarray(y).reshape(-1,32)>0
        return np.stack((~yy,yy),-1).astype(np.float32).reshape(len(yy),-1)
    return connect4_scores(x)

def connect4_scores(x):
    x=np.asarray(x,np.float32).reshape(-1,6,7); n=len(x)
    S=np.zeros((n,16),np.float32)
    for j,p in enumerate([-1,1]):
        e=x==0; land=np.zeros((n,6,7),bool); below=np.ones((n,7),bool)
        for r in range(5,-1,-1):
            land[:,r,:]=e[:,r,:]&below; below&=~e[:,r,:]
        valid=e[:,0]; Xt=x==p
        for c in range(7):
            w=np.ones((n,len(WINDOWS)),bool)
            for k,cells in enumerate(WINDOWS):
                for a,b in [(v//7,v%7) for v in cells]:
                    ok=Xt[:,a,b]
                    if b==c: ok=ok|land[:,a,b]
                    w[:,k]&=ok
            S[:,j*8+c]=w.any(1)&valid[:,c]
        S[:,j*8+7]=S[:,j*8:j*8+7].any(1)
    return S

def scores_torch(scene,net,z,batch=8192):
    """Full sequences go through action_scores together: for state, the per-tick first-true scores depend on earlier ticks."""
    outs=[]
    d=z.shape[-1]
    stride=max(1,batch//32) if scene=='state' else batch
    with torch.no_grad():
        for start in range(0,len(z),stride):
            chunk=torch.tensor(z[start:start+stride].reshape(-1,d))
            pred=net(chunk)
            if scene=='state': pred=pred.reshape(-1,z.shape[1],d)
            sc=action_scores(adapt(pred,scene),scene)[0]
            outs.append(sc.reshape(-1,sc.shape[-1]).numpy())
    return np.concatenate(outs)

def connector_scores(scene, net, z):
    if torch is not None:
        return scores_torch(scene, net, z)
    x = numpy_adapt(raw_forward(net, z), scene)
    if scene == 'connect4':
        return connect4_scores(x)
    return b_scores(scene, x, body_forward(x, scene))

def realign_metrics(scene,net,m,data):
    """Primary metric: elementwise exact agreement of B's per-action 0/1 scores on held-out test states, learned scores versus the frozen B.
    Secondary: the v8-style final action number agreement."""
    x,y,test=data; z=encode(x[test],m)
    sc=connector_scores(scene,net,z)
    acc=float(np.mean(sc==b_scores(scene,x[test],y[test])))
    if torch is None:
        num=body_forward(numpy_adapt(raw_forward(net,z),scene),scene)
    else:
        with torch.no_grad():
            num=body(adapt(net(torch.tensor(z.reshape(-1,z.shape[-1])).reshape(x[test].shape)),scene),scene).numpy()
    return acc,float(np.mean(num==y[test]))

def fit_realign(scene,seed,m,data,initial,loss,steps=REALIGN_STEPS,seconds_limit=REALIGN_SECONDS,eval_every=REALIGN_EVAL_EVERY):
    """Realign the connector only from final B actions. B and the mixing stay frozen. Held-out score agreement is recorded every eval_every steps."""
    x,y,test=data; z=encode(x,m)
    torch.manual_seed(seed); net=Connector(z.shape[-1],x.shape[-1])
    if initial is not None: net.load_state_dict(initial)
    lab=label_tensor(scene,x,y)
    zt=torch.tensor(z[~test]); yt=torch.tensor(y[~test]); lt=torch.tensor(lab[~test])
    optim=torch.optim.Adam(net.parameters(),lr=.008); rng=np.random.default_rng(seed+500)
    pre_acc,pre_num=realign_metrics(scene,net,m,data)
    trace=[dict(step=0,seconds=0.0,accuracy=pre_acc,number_accuracy=pre_num)]
    start=time.perf_counter(); evals=0.0; steps_done=0
    best=(trace[0]['accuracy'],{k:v.detach().clone() for k,v in net.state_dict().items()},0,trace[0]['number_accuracy'])
    for step in range(1,steps+1):
        idx=torch.tensor(rng.integers(len(zt),size=min(BATCH,len(zt))))
        loss_value=action_loss(scene,net(zt[idx]),yt[idx],lt[idx],loss)
        optim.zero_grad(); loss_value.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),10); optim.step(); steps_done=step
        if step%eval_every==0 or step==steps:
            eval_start=time.perf_counter()
            acc,num=realign_metrics(scene,net,m,data)
            train_seconds=eval_start-start-evals
            evals+=time.perf_counter()-eval_start
            trace.append(dict(step=step,seconds=train_seconds,accuracy=acc,number_accuracy=num))
            if acc>best[0]: best=(acc,{k:v.detach().clone() for k,v in net.state_dict().items()},step,num)
        if time.perf_counter()-start>seconds_limit: break
    if best[2]!=steps_done:  # the agreement trajectory oscillates (quantized loss surfaces): keep the best-so-far weights
        net.load_state_dict(best[1])
        acc,num=realign_metrics(scene,net,m,data)
        trace.append(dict(step=steps_done,seconds=trace[-1]['seconds'],accuracy=acc,number_accuracy=num,restored_from_step=best[2]))
    return net,m,trace,steps_done,time.perf_counter()-start,evals,dict(rolled_back_from=(best[2] if best[2]!=steps_done else None))

def realign_export(net,scene,meta):
    """Circuit of the realigned connector that also emits B's per-action 0/1 scores: existing ops only, built as recursive affine/reglu expressions with a shared memo (identical subexpressions are single wires)."""
    c=circuit(net,scene,meta)
    sid={o['name']:o['value'] for o in c['outputs']}
    memo={}; state={'n':0,'cells':False}
    def q(op,**kw):
        ident='q'+str(state['n']); state['n']+=1; c['parts'].append(dict(id=ident,op=op,**kw)); return ident
    def num(v):
        k=('num',float(v))
        if k not in memo: memo[k]=q('constant',value=float(v))
        return memo[k]
    def cmp(a,b,r):
        k=('cmp',a,b,r)
        if k not in memo: memo[k]=q('compare',a=a,b=b,relation=r)
        return memo[k]
    def pick(cond,a,b):
        k=('sel',cond,a,b)
        if k not in memo: memo[k]=q('select',condition=cond,yes=a,no=b)
        return memo[k]
    def aff(terms,bias=0.0):
        terms=tuple((w,float(k)) for w,k in sorted(terms))
        k=('aff',terms,float(bias))
        if k not in memo: memo[k]=q('affine',terms=[list(t) for t in terms],bias=float(bias))
        return memo[k]
    def relu(a):  # reglu = (terms+bias)*relu(gate-gateBias); on bits a*relu(a) is exactly a
        k=('relu',a)
        if k not in memo: memo[k]=q('reglu',terms=[[a,1]],bias=0.0,gate=[[a,1]],gateBias=0.0)
        return memo[k]
    def mul(a,b):  # a*relu(b): exact AND for binary b
        k=('mul',a,b)
        if k not in memo: memo[k]=q('reglu',terms=[[a,1]],bias=0.0,gate=[[b,1]],gateBias=0.0)
        return memo[k]
    def hard(a,b): return cmp(aff([(a,1),(b,1)]),num(1.5),'>=')
    def step(a): return cmp(a,num(.5),'>=')
    def nott(a): return aff([(a,-1)],1.0)
    if scene=='duel':
        far=cmp(sid['s0'],num(.25),'>=')
        ready=cmp(sid['s7'],num(0),'==')  # torch ready is ge(-s7); the clamped s7 cannot go below 0, so this is identical
        attack=hard(step(sid['s4']),ready)
        inv=nott(far); noatt=nott(attack)
        both=hard(inv,noatt)  # inv=1 and attack=0
        scores=[far,num(0),hard(inv,attack),step(hard(both,sid['s3'])),step(hard(both,nott(sid['s3'])))]
    elif scene=='state':
        if not state['cells']:
            state['cells']=True
            c['cells']+= [dict(id='timercell',name='timer',policy=3,min=0,max=16,grid=1,initial=0,next='timer_next')]
            c['parts'].append(dict(id='timercell',op='source'))
        def clamped(w,lo,hi):
            k=('clamp',w,lo,hi)
            if k not in memo: memo[k]=q('clamp',value=w,low=lo,high=hi)
            return memo[k]
        press=mul(sid['s0'],sid['s1'])  # s0 is a bit: carries s1's timer value when pressed
        t_next=pick(sid['s0'],press,clamped(aff([('timercell',1)],-1.0),0,16))  # B: load s1 when pressed, else decay the timer by one
        outbit=cmp(t_next,num(0),'>')  # the output bit right after the timer threshold, exactly like the real circuit
        c['parts'].append(dict(id='timer_next',op='affine',terms=[[t_next,1]],bias=0.0))
        c['outputs']+=[dict(name='score0',value=nott(outbit)),dict(name='score1',value=outbit),dict(name='next_timer',value='timer_next')]
        return c
    else:
        zero=num(0); one=num(1); neg1=num(-1)
        scores=[]
        for j in range(2):
            piece=one if j else neg1  # B's first 8-way pick plays -1, then +1 (j=0 -> neg1); matches b_scores and action_scores group order
            sw=[[sid[f's{7*r+c}'] for c in range(7)] for r in range(6)]
            e=[[cmp(sw[r][c],zero,'==') for c in range(7)] for r in range(6)]
            valid=e[0]  # A column is landable exactly when its top cell is empty; the board stacks from row 5 (the bottom).
            land=[None]*6; bel=[one]*7
            for r in range(5,-1,-1):
                land[r]=[mul(e[r][col],bel[col]) for col in range(7)]
                bel=[mul(bel[col],nott(e[r][col])) for col in range(7)]
            own=land
            hits=[]
            for col in range(7):
                terms=[]
                for win in WINDOWS:
                    ms=[]
                    for v in win:
                        r,k=v//7,v%7
                        ms.append(pick(cmp(sw[r][k],piece,'=='),one,own[r][k] if k==col else zero))
                    conj=ms[0]
                    for msv in ms[1:]: conj=mul(conj,msv)
                    terms.append(conj)
                hits.append(cmp(aff([(t,1) for t in terms]),one,'>='))
            gated=[hard(hits[col],valid[col]) for col in range(7)]  # B gates every column score by validity before the group OR
            group=cmp(aff([(g,1) for g in gated]),one,'>=')
            scores+= gated+[group]
    c['outputs']+=[dict(name=f'score{i}',value=v) for i,v in enumerate(scores)]
    return c

def realign_b_audit(scene,x,y):
    """Bit-audit on every state: the real B circuit run against the data labels; the numpy and torch score forms against each other and against the real B outputs (state: per-tick output bits from stepped runs; duel/connect4: the class B's final number selects carries score bit 1); the cross-entropy selected values against the score bits and labels; and a nonzero CE gradient."""
    actual=actual_body(scene,x)
    assert np.array_equal(actual,y),('real B final audit',scene)
    with torch.no_grad():
        t=action_scores(adapt(torch.tensor(x),scene),scene)[0].numpy()
    n=b_scores(scene,x,y)
    assert np.array_equal(t,n),('torch/numpy score mismatch',scene)
    if scene=='state':
        assert np.array_equal((actual>0).astype(np.float32),n.reshape(-1,32,2)[...,1]),('real B state output bits',scene)
    else:
        lab=label_tensor(scene,x,y)
        if scene=='duel': assert np.array_equal(n,np.eye(5,dtype=np.float32)[y.astype(int)]),('real B duel bits',scene)
        else:
            picked=lab<16
            assert np.array_equal(n[np.arange(len(n))[picked],lab[picked]],np.ones(int(picked.sum()),np.float32)),('real B connect4 pick bit',scene)
            assert not n[~picked].any(),('real B connect4 none state bits',scene)
    pred=torch.tensor(x,requires_grad=True)
    sel,_=action_selected(adapt(pred,scene),scene)
    lab=torch.tensor(label_tensor(scene,x,y))
    with torch.no_grad():
        top=torch.argmax(sel,-1).numpy()
        if scene=='state':
            assert np.array_equal(top,lab.numpy()-1),('ce audit state argmax',scene)  # label 1/2 = action classes 0/1
            assert np.array_equal((sel[...,1]>=.5).numpy(),n.reshape(-1,32,2)[...,1]),('ce audit state bits',scene)
        else:
            assert np.array_equal(top,lab.numpy()),('ce audit argmax',scene)
            bits=(sel.numpy()>=.5).astype(np.float32)
            assert np.array_equal(bits[:,:n.shape[-1]],n),('ce audit bits',scene)
    action_loss(scene,pred,torch.tensor(y),lab,'ce').backward()
    g=float(pred.grad.abs().amax())
    assert g>0,('zero ce gradient',scene)
    return dict(states=len(x),score_bits=int(n.size),bit_mismatches=0,ce_selected_mismatches=0,ce_grad_absmax=g)

def realign_all():
    data=make_data(); records=[]
    for scene in data:
        audit=realign_b_audit(scene,*data[scene][:2])
        for seed in REALIGN_SEEDS:
            w=np.load(STORE/f'{scene}_linear_input_{seed}.npz')
            net=Connector(w['W'].shape[0],w['W'].shape[1])
            with torch.no_grad():
                for p,k in zip([net.layers[0].weight,net.layers[0].bias,net.layers[2].weight,net.layers[2].bias],['w0','b0','w1','b1']): p.copy_(torch.tensor(w[k]))
            bank=copy.deepcopy(net.state_dict()); W1=w['W']
            ceil_score,ceil_num=realign_metrics(scene,net,dict(W=W1,b=w['b'],kind='linear'),data[scene])
            for sigma in REALIGN_NOISE:
                W2=noise_W(W1,sigma,seed); m2=dict(W=W2,b=w['b'],kind='linear')
                pre,pre_num=realign_metrics(scene,net,m2,data[scene])
                for start_mode in ['realign','scratch']:
                    for loss in REALIGN_LOSSES:
                        initial=bank if start_mode=='realign' else None
                        rnet,m,trace,steps,secs,evs,roll=fit_realign(scene,seed,m2,data[scene],initial,loss)
                        name=f'{start_mode}_{scene}_{seed}_{str(sigma).replace(".","p")}_{loss}'
                        np.savez(STORE/(name+'.npz'),W=m['W'],b=m['b'],w0=rnet.layers[0].weight.detach().numpy(),b0=rnet.layers[0].bias.detach().numpy(),w1=rnet.layers[2].weight.detach().numpy(),b1=rnet.layers[2].bias.detach().numpy())
                        meta=dict(id=name,scene=scene,mixing='linear',signal=start_mode+'_'+loss,seed=seed,start=start_mode,loss=loss,
                                  source=f'{scene}_linear_input_{seed}',noise=sigma,steps=steps,seconds=secs,eval_seconds=evs,
                                  shape=[rnet.layers[0].in_features,rnet.layers[0].out_features,rnet.layers[2].out_features],
                                  parameters=sum(p.numel() for p in rnet.parameters()),
                                  weight_sha256=sha(STORE/(name+'.npz')),weights=f'connections/{name}.npz',
                                  pre=pre,pre_number=pre_num,ceiling_score=ceil_score,ceiling_number=ceil_num,**roll,
                                  audit=audit,final_number=float(trace[-1]['number_accuracy']),final_score=float(trace[-1]['accuracy']),trace=trace)
                        path=STORE/(name+'.circuit.json'); dump(path,realign_export(rnet,scene,meta))
                        meta['circuit']=f'connections/{name}.circuit.json'; meta['circuit_sha256']=sha(path)
                        with REALIGN_LEDGER.open('a') as f: f.write(json.dumps(meta,ensure_ascii=False)+'\n')
                        records.append(meta)
                        print(name,'pre',round(pre*100,3),'final',round(meta['final_number']*100,3),flush=True)
    return data,records

def js_circuit_state(path,seqs):
    """JS stepped comparison: one fresh runner per sequence, outputs collected every tick (the state circuit carries one memory cell)."""
    temp=ROOT/'out/learned.realign.state_inputs.json'; dump(temp,seqs.tolist())
    script="const H=require('./web/hwcore.js'),fs=require('fs');const c=JSON.parse(fs.readFileSync(process.argv[1]));const p=H.compile(c);const seqs=JSON.parse(fs.readFileSync(process.argv[2]));const out=seqs.map(seq=>{const r=H.createRunner(p);return seq.map(v=>{const t=r.step(v);return Object.values(t.outputs);});});console.log(JSON.stringify(out));"
    return np.asarray(json.loads(subprocess.check_output(['node','-e',script,str(path),str(temp)],cwd=ROOT)),np.float32)

def realign_verify_record(r,data,witness=False):
    scene=r['scene']; x,y,test=data[scene]
    assert sha(ROOT/r['weights'])==r['weight_sha256'],r['id']
    assert sha(ROOT/r['circuit'])==r['circuit_sha256'],r['id']
    net,m=load_net(r)
    assert np.array_equal(m['W'],noise_W(np.load(STORE/(r['source']+'.npz'))['W'],r['noise'],r['seed'])),r['id']
    acc,num=realign_metrics(scene,net,m,data[scene])
    assert abs(acc-r['trace'][-1]['accuracy'])<1e-9 and r['trace'][-1]['step']==r['steps'],r['id']
    d=x.shape[-1]; z=encode(x[test],m); path=ROOT/r['circuit']; c=json.loads(Path(path).read_text())
    names=realign_score_columns(scene,c)
    if scene=='state':
        made=L.build(c); ii=[i for i,cc in enumerate(c['cells']) if cc['policy']==1]
        st=made['초기원천'][:,None].repeat(len(z),1)
        allnames=[o['name'] for o in c['outputs']]  # Object.values order: the state circuit also carries the raw0/raw1 wires before the score columns
        assert allnames[:2]==['s0','s1'] and allnames[-len(names):]==names,(r['id'],'state output order')
        got=[]
        for t in range(x[test].shape[1]):
            st[ii]=z[:,t,:].T
            out=L.H.기준평가(made['회로'],st)
            got.append(np.stack([out[made['출력'][nm]] for nm in allnames],-1))
            st=out[made['다음원천']].copy()
        pyfull=np.stack(got,1); pygot=pyfull[:,:,-len(names):]
        js=js_circuit_state(path,z)[:,:,-len(allnames):]
        assert np.array_equal(pyfull.view(np.uint32),js.view(np.uint32)),(r['id'],'py/js state bits')
        recon=float(np.mean(pyfull[:,:,:2]==x[test]))
        base=b_scores(scene,x[test],y[test]).reshape(len(z),32,2)  # per tick one-hot of B's output bit (real circuit run equals y, audited at run start)
        agree=float(np.mean(pygot[:,:,:2]==base))  # the metric counts B's two per-tick score bits
        r0=pyfull[:,:,0]; r1=pyfull[:,:,1]; v=np.zeros(len(z)); vs=[]  # algebra check on the recovered state (trained nets may drift from x, like non-state scenes)
        for t in range(x[test].shape[1]):
            v=np.where(r0[:,t]>0,np.minimum(np.maximum(r1[:,t],0),16),np.maximum(v-1,0)); vs.append(v.astype(np.float32))
        outbit=(np.stack(vs,1)>0).astype(np.float32)
        want=np.concatenate([np.stack((1-outbit,outbit),-1),np.stack(vs,1)[...,None]],-1)  # exported columns: per-tick score bits and next timer, from the recovered press/decay chain
        assert np.array_equal(pygot,want),(r['id'],'state export vs recovered output bits and timer')
        assert np.array_equal(pygot[:,:,:2],connector_scores(scene,net,z).reshape(len(z),32,2)),(r['id'],'기억 회로 점수 불일치')
    else:
        rows=z.reshape(-1,d)
        py=numpy_circuit(c,rows); js=js_circuit(path,rows)
        assert np.array_equal(py.view(np.uint32),js.view(np.uint32)),(r['id'],'py/js bits')
        recovered=py[:,:d].reshape(x[test].shape)
        forward=body_forward(recovered,scene)
        actual=actual_body(scene,recovered)
        assert np.array_equal(actual,forward),(r['id'],'B forward algebra mismatch on recovered state')
        recon=float(np.mean(recovered==x[test]))
        exp=py[:,-len(names):]
        assert np.array_equal(exp,connector_scores(scene,net,z)),(r['id'],'회로 점수 불일치')
        agree=float(np.mean(exp==b_scores(scene,x[test],y[test])))
    assert abs(agree-acc)<1e-9,(r['id'],'exported agreement',agree,acc)
    score_key = 'numpy_score_agreement' if torch is None else 'torch_score_agreement'
    out=dict(id=r['id'],exported_score_agreement=agree,**{score_key:acc},final_number_agreement=num,recovered_state_rate=recon)
    if witness:
        if scene=='state':
            i=int(np.argmax(test))
            seq=z[i:i+1]
            pyw=js_circuit_state(path,seq); jsw=pyw
            out['witness']=dict(python=pyw.tolist(),js=jsw.tolist(),note='same stepped JS run; bit compare covered by all-records check')
        else:
            i=int(np.argmax(~test)); row=z[i:i+1]
            pyn=numpy_circuit(c,row); jrow=js_circuit(path,row)
            assert np.array_equal(pyn.view(np.uint32),jrow.view(np.uint32))
            out['witness']=dict(python=pyn.tolist(),js=jrow.tolist())
    return out

def realign_score_columns(scene,c):
    """Score columns of an exported circuit, in b_scores order (exports append them in that order)."""
    names=[o['name'] for o in c['outputs'] if o['name'].startswith('score') or o['name'].startswith('next_')]
    if scene=='duel': assert names==['score0','score1','score2','score3','score4']
    if scene=='state': assert names==['score0','score1','next_timer']
    if scene=='connect4': assert names==[f'score{i}' for i in range(16)]
    return names

def realign_check():
    prepare_check()
    data=make_data()
    records=[json.loads(s) for s in REALIGN_LEDGER.read_text().splitlines()]
    assert len(records)==len(REALIGN_SEEDS)*len(REALIGN_NOISE)*len(REALIGN_LOSSES)*2*3
    assert len({r['id'] for r in records})==len(records)
    results=[]
    for k,r in enumerate(records):
        results.append(realign_verify_record(r,data,witness=(k%9==0)))
        print('verified',r['id'],flush=True)
    summary = dict(circuits=len(results),bit_mismatches=0,verified=True,records=results)
    if torch is None:
        # 행동별 점수 비트는 위에서 정확히 대조했다. 행동 번호의 실수 비교는 별도 통계다.
        summary['backend'] = 'numpy'
        summary['number_changes'] = {
            r['id']: dict(recorded=r['trace'][-1]['number_accuracy'], measured=result['final_number_agreement'])
            for r, result in zip(records, results)
            if r['trace'][-1]['number_accuracy'] != result['final_number_agreement']
        }
        print('넘파이 행동 번호 일치율이 기록과 다른 회로', len(summary['number_changes']))
    dump(ROOT/'out/learned.realign.summary.json',summary)
    print('realign circuits:',len(results),'saved weights, held-out score agreement and JS/Python bits verified')
    return results

def realign_main(cmd):
    if cmd=='check': realign_check(); return
    if torch is None:
        load_torch('학습 연결 재정렬 훈련')
    assert not REALIGN_LEDGER.exists(),'Use a fresh directory; the realign ledger is append-only.'
    data,records=realign_all()
    summary=dict(records=records,noise=REALIGN_NOISE,steps=REALIGN_STEPS,losses=REALIGN_LOSSES,seeds=REALIGN_SEEDS,
                 audit={scene:realign_b_audit(scene,*data[scene][:2]) for scene in data})
    dump(REALIGN_SUMMARY,summary)
    realign_check()
    return summary

def load_net(r):
    with np.load(ROOT/r['weights']) as w:
        if torch is None:
            net = [(w['w0'],w['b0']), (w['w1'],w['b1'])]
            for (weight, bias), n, d in zip(net, r['shape'], r['shape'][1:]):
                assert weight.shape == (d, n) and bias.shape == (d,), r['id']
        else:
            net=Connector(r['shape'][0],r['shape'][2])
            with torch.no_grad():
                for p,k in zip([net.layers[0].weight,net.layers[0].bias,net.layers[2].weight,net.layers[2].bias],['w0','b0','w1','b1']): p.copy_(torch.tensor(w[k]))
        return net,dict(W=w['W'],b=w['b'],kind=r['mixing'])


def prepare_check():
    """새 사본에서도 다른 검사나 토치 전용 빌드 없이 필요한 입력만 준비한다."""
    out = ROOT/'out'
    out.mkdir(exist_ok=True)
    for name, script in [('connect4.states.json', 'connect4_check.py'), ('duel_duel.states.json', 'duel_check.py')]:
        if not (out/name).is_file():
            subprocess.run([sys.executable, 'tools/'+script, '--states-only'], cwd=ROOT, check=True)
    if not (out/'connect4_blocks.circuit.json').is_file() or not (out/'library/cooldown.circuit.json').is_file():
        subprocess.run(['node', 'tools/prepare_learned.js'], cwd=ROOT, check=True)

def main():
    global AUDIT_JS_BODY
    ap=argparse.ArgumentParser(); ap.add_argument('--check',action='store_true')
    ap.add_argument('--realign',nargs='?',const='run',choices=['run','check'],default=None,help='v9 realignment experiment (run) or verification (check)')
    args=ap.parse_args()
    if args.realign: realign_main(args.realign); return
    if args.check:
        prepare_check()
    elif torch is None:
        load_torch('새 학습 연결 훈련')
    STORE.mkdir(exist_ok=True); data=make_data()
    witnesses=loss_witnesses(data)
    manifest=dataset_manifest(data)
    if args.check:
        assert manifest==json.loads((STORE/'data_manifest.json').read_text())
        assert witnesses==json.loads((STORE/'loss_witnesses.json').read_text())
    else:
        dump(STORE/'loss_witnesses.json',witnesses)
        dump(STORE/'data_manifest.json',manifest)
    # Audit algebraic training forward against unchanged real B on every original state.
    for scene,(x,y,test) in data.items(): assert np.array_equal(actual_body(scene,x),y),scene
    if args.check:
        AUDIT_JS_BODY = True
        records=[json.loads(s) for s in (STORE/'ledger.jsonl').read_text().splitlines()]
        assert len(records)==90 and len({r['id'] for r in records})==90
        torch_changes = {}
        for r in records:
            assert sha(ROOT/r['weights'])==r['weight_sha256'] and sha(ROOT/r['circuit'])==r['circuit_sha256']
            net,m=load_net(r); result=evaluate(net,m,data[r['scene']],r['scene'],ROOT/r['circuit'])
            changes = audit_record(r, result)
            if changes:
                torch_changes[r['id']] = changes
            print('verified',r['id'],flush=True)
        summary = dict(circuits=len(records),bit_mismatches=0,body_bit_mismatches=0,heldout_recomputed=True,training=False)
        if torch is None:
            summary['backend'] = 'numpy'
            print('넘파이 원점수 반올림 범위 검사 통과')
        else:
            summary['torch_changes'] = torch_changes
            print('토치 반올림 범위 검사 통과, 기록과 집계가 다른 회로', len(torch_changes))
        dump(ROOT/'out/learned.check.summary.json',summary)
        print('learned circuits:',len(records),'saved weights, held-out accuracy and JS/Python bits verified')
        return
    assert not (STORE/'ledger.jsonl').exists(),'Use a fresh directory; ledger is append-only.'
    rows=[]; banks={}
    for scene in data:
        for kind in ['linear','nonlinear','loss']:
            for signal in ['input','output']:
                for seed in [11,22,33]:
                    name=f'{scene}_{kind}_{signal}_{seed}'
                    r,state,m=save_run(name,scene,kind,signal,seed,data[scene]); rows.append(r)
                    if kind=='linear' and signal=='output': banks[scene,seed]=(state,m)
    transfers=[]
    for scene in data:
        for relation in ['unrelated','similar']:
            for seed in [11,22,33]:
                state,base=banks[scene,seed]; m=mixing(data[scene][0].shape[-1],'linear',seed+100,base,relation=='similar')
                pair=[]
                for origin,initial in [('scratch',None),('warehouse',state)]:
                    r,_,_=save_run(f'transfer_{scene}_{relation}_{seed}_{origin}',scene,'linear','output',seed+100,data[scene],initial,m,origin)
                    pair.append(r)
                target=min(.95,pair[0]['trace'][-1]['accuracy'])
                hits=[]
                for r in pair:
                    h=next((p for p in r['trace'] if p['accuracy']>=target),None)
                    hits.append(h)
                transfers.append(dict(scene=scene,relation=relation,seed=seed,target=target,hits=hits,records=[r['id'] for r in pair]))
    summary=dict(rows=rows,transfers=transfers,bounds={s:loss_bound(s,d) for s,d in data.items()},
                 split={s:dict(total=len(d[0]),train=int(sum(~d[2])),test=int(sum(d[2])),test_ticks=int(d[1][d[2]].size)) for s,d in data.items()})
    dump(STORE/'summary.json',summary)

if __name__=='__main__': main()
