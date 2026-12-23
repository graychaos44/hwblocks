"""Frozen connector / rank-eight adapter controlled experiment.
Exact hard B forward, explicitly specified surrogate derivatives only in backward.
"""
import os
for k in ['OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS']:os.environ[k]='2'
import sys,json,time,copy,hashlib,math
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'py'))
from hwblocks_torch import load_torch
torch = load_torch('얼린 연결망과 어댑터 만들기')
import numpy as np
from torch import nn
import hwblocks_paths as P
from hwblocks_connect import Connector

torch.set_num_threads(2)
STORE=ROOT/'connections/frozen';STORE.mkdir(exist_ok=True)
SEEDS=[11,22,33];NOISE=[.05,.1];METHODS=['full','adapter','l2','hint1','hint10','ceiling'];LOSSES=['num','ce']
MASK=torch.tensor(P.MASK);OWNER=torch.tensor(P.OWNER);PAIR=torch.tensor(P.PAIRS)
# Each pair has a different number of unique paths. Pad with an always blocked path.
RINDEX=torch.full((190,max(np.bincount(P.OWNER))),len(P.OWNER),dtype=torch.long)
for k in range(190):
    ids=np.flatnonzero(P.OWNER==k);RINDEX[k,:len(ids)]=torch.tensor(ids)
NEIGH=torch.tensor([[((r+dr)*8+c+dc) if 0<=r+dr<8 and 0<=c+dc<8 else 64 for dr,dc in P.DIRS] for r in range(8) for c in range(8)])
def ste(h,s):return h.detach()+(s-s.detach())
def bit(x):return ste((x>=.5).float(),x)
def onehot(x):return ste(torch.nn.functional.one_hot(x.argmax(-1),x.shape[-1]).float(),x)
def quant(x,scene):
    if scene=='maze':return torch.cat([bit(x[:,:64]),onehot(x[:,64:128]),onehot(x[:,128:])],1)
    return ste(torch.floor(x.clamp(0,5)+.5),x.clamp(0,5))

def maze_scores(x):
    free=1-x[:,:64];s=x[:,64:128];t=x[:,128:];reach=t*free;history=[]
    for _ in range(64):
        history.append(reach)
        pad=torch.cat([reach,torch.zeros_like(reach[:,:1])],1)
        reach=free*torch.maximum(reach,pad[:,NEIGH].amax(-1))
    distance=64-torch.stack(history).sum(0)
    valid=(reach*s).sum(1);same=(s*t).sum(1);moving=valid*(1-same)
    padded=torch.cat([distance,torch.full_like(distance[:,:1],64)],1)
    ds=(padded[:,NEIGH]*s[:,:,None]).sum(1)
    chosen=torch.nn.functional.one_hot(ds.argmin(1),4).float()
    # Exact tie-priority argmin forward. Softmax is the documented argmin STE.
    direction=ste(chosen,torch.softmax(-ds,1))*moving[:,None]
    return torch.cat([(1-moving)[:,None],direction],1),valid

def sichuan_scores(x):
    occ=bit(x);empty=ste(((occ@MASK.T)==0).float(),1-occ@MASK.T)
    routes=torch.cat([empty,torch.zeros_like(empty[:,:1])],1)[:,RINDEX].amax(-1)
    a=x[:,PAIR[:,0]];b=x[:,PAIR[:,1]]
    eq=ste((a==b).float(),1-(a-b).abs())
    hits=occ[:,PAIR[:,0]]*eq*routes
    remaining=torch.cumprod(torch.cat([torch.ones_like(hits[:,:1]),1-hits],1),1)
    first=hits*remaining[:,:-1]
    return torch.cat([remaining[:,-1:],first],1),1-remaining[:,-1]

def scores(raw,scene):
    x=quant(raw,scene)
    return maze_scores(x) if scene=='maze' else sichuan_scores(x)
def output_from_scores(sc,valid,scene):
    if scene=='maze':return torch.cat([valid[:,None],sc[:,1:]],1)
    idx=(sc[:,1:]*torch.arange(190)).sum(1)-sc[:,0]
    return torch.stack([valid,idx],1)

def make_data(scene):
    file=STORE/(scene+'.data.npz')
    if file.exists():return dict(np.load(file))
    if scene=='sichuan':return make_sichuan_data(file)
    rule=P.maze_rule if scene=='maze' else P.sichuan_rule
    # Separate quotas per split; duplicate raw states rejected globally.
    rng=np.random.default_rng(10028 if scene=='maze' else 20028);seen=set();xs=[];ys=[];split=[];attempts=0
    for part,n in [(0,2048),(1,512),(2,512)]:
        counts=[0,0]
        while min(counts)<n//2:
            attempts+=1
            if scene=='maze':
                x=P.random_rows(scene,1,int(rng.integers(2**31)))[0]
                # Valid original start and goal cells, including a rare start==goal.
                x[np.argmax(x[64:128])]=0;x[np.argmax(x[128:])]=0
            else:
                # Random proper coloring with unique boundary sides gives a hard
                # no-pair starting board; holes/mutations then create both labels.
                x=sichuan_candidate(rng)
            key=x.tobytes()
            if key in seen:continue
            y=rule(x);k=y[0]
            if counts[k]>=n//2:continue
            seen.add(key);counts[k]+=1;xs.append(x);ys.append(y);split.append(part)
    data=dict(x=np.array(xs,np.float32),y=np.array(ys,np.float32),split=np.array(split),attempts=np.array(attempts))
    np.savez(file,**data);return data

def sichuan_candidate(rng):
    while True:
        board=[]
        for i in range(20):
            r,c=divmod(i,5);forbidden=set()
            if r:forbidden.add(board[i-5])
            if c:forbidden.add(board[i-1])
            if r in [0,3]:forbidden.update(board[r*5:i])
            if c in [0,4]:forbidden.update(board[c:i:5])
            choices=[v for v in range(1,6) if v not in forbidden]
            if not choices:break
            board.append(int(rng.choice(choices)))
        if len(board)==20:break
    x=np.array(board,np.float32)
    x[rng.random(20)<rng.uniform(0,.45)]=0
    if rng.random()<.5:
        for _ in range(int(rng.integers(1,4))):x[int(rng.integers(20))]=rng.integers(1,6)
    return x

def make_sichuan_data(file):
    # Matched occupied-cell patterns per positive/negative pair. Graph coloring
    # forbids equal colors at every geometrically connectable pair in negatives.
    rng=np.random.default_rng(20028);seen=set();xs=[];ys=[];splits=[];attempts=0
    starts=np.r_[0,np.flatnonzero(np.diff(P.OWNER))+1]
    for part,n in [(0,2048),(1,512),(2,512)]:
        made=0
        while made<n:
            attempts+=1;occ=np.zeros(20,np.float32);occ[rng.choice(20,int(rng.integers(13,21)),replace=False)]=1
            route=np.logical_or.reduceat(P.MASK@occ==0,starts)
            edges=[(a,b) for (a,b),ok in zip(P.PAIRS,route) if ok and occ[a] and occ[b]]
            adj=[set() for _ in range(20)]
            for a,b in edges:adj[a].add(b);adj[b].add(a)
            colors=np.zeros(20,int);todo=set(np.flatnonzero(occ));budget=[5000]
            def color():
                budget[0]-=1
                if budget[0]<0:return False
                if not todo:return True
                priorities={v:rng.random() for v in todo}
                v=max(todo,key=lambda u:(len({colors[w] for w in adj[u] if colors[w]}),len(adj[u]),priorities[u]))
                forbidden={colors[w] for w in adj[v]};todo.remove(v)
                for c in rng.permutation(np.arange(1,6)):
                    if c in forbidden:continue
                    colors[v]=c
                    if color():return True
                colors[v]=0;todo.add(v);return False
            if not edges or not color():continue
            negative=colors.astype(np.float32);positive=negative.copy();a,b=edges[int(rng.integers(len(edges)))];positive[a]=positive[b]
            pair=[negative,positive];keys=[x.tobytes() for x in pair]
            if any(k in seen for k in keys):continue
            yy=[P.sichuan_rule(x) for x in pair]
            assert [y[0] for y in yy]==[0,1]
            assert np.array_equal(negative>0,positive>0)
            for x,y,key in zip(pair,yy,keys):seen.add(key);xs.append(x);ys.append(y);splits.append(part)
            made+=2
    data=dict(x=np.array(xs,np.float32),y=np.array(ys,np.float32),split=np.array(splits),attempts=np.array(attempts))
    np.savez(file,**data);return data

class Model(nn.Module):
    def __init__(self,core,adapter):
        super().__init__();self.core=copy.deepcopy(core);self.adapter=adapter;d=core.layers[0].in_features
        self.U=nn.Parameter(torch.zeros(d,8),requires_grad=adapter);self.V=nn.Parameter(torch.randn(8,d)/math.sqrt(d),requires_grad=adapter)
        if adapter:
            for p in self.core.parameters():p.requires_grad_(False)
    def forward(self,z):return self.core(z+(z@self.V.T)@self.U.T) if self.adapter else self.core(z)

def accuracy(model,z,y,scene):
    with torch.no_grad():
        out=[]
        for batch in z.split(128):
            sc,v=scores(model(batch),scene);out.append(output_from_scores(sc,v,scene))
        pred=torch.cat(out)
        return float((pred==y).all(1).float().mean()),float(((pred[:,0]>0)==(y[:,0]>0)).float().mean())

def train_core(scene,seed,data):
    file=STORE/f'{scene}_{seed}.base.pt'
    if file.exists():return torch.load(file,weights_only=False)
    torch.manual_seed(seed);x=torch.tensor(data['x']);tr=data['split']==0;d=x.shape[1]
    W=np.linalg.qr(np.random.default_rng(seed).normal(size=(d,d)))[0].astype(np.float32)
    z=x@torch.tensor(W.T);core=Connector(d,d);opt=torch.optim.Adam(core.parameters(),lr=.008)
    gen=torch.Generator().manual_seed(seed+400);start=time.perf_counter()
    for step in range(1,2001):
        ii=torch.tensor(np.flatnonzero(tr))[torch.randint(sum(tr),(128,),generator=gen)]
        loss=(core(z[ii])-x[ii]).square().mean();opt.zero_grad();loss.backward();opt.step()
        if time.perf_counter()-start>285:break
    model=Model(core,False);base=dict(W=W,core=core.state_dict(),steps=step,seconds=time.perf_counter()-start,train_mse=float(loss.detach()),validation=accuracy(model,z[data['split']==1],torch.tensor(data['y'][data['split']==1]),scene)[0],test=accuracy(model,z[data['split']==2],torch.tensor(data['y'][data['split']==2]),scene)[0])
    torch.save(base,file);return base

def fit(scene,seed,noise,method,loss_kind,data,base):
    name=f'{scene}_{seed}_{noise}_{method}_{loss_kind}';path=STORE/(name+'.json')
    if path.exists():return json.loads(path.read_text())
    torch.manual_seed(seed+900);d=data['x'].shape[1];core=Connector(d,d);core.load_state_dict(base['core']);model=Model(core,method not in ['full','ceiling'])
    initial=copy.deepcopy(model.state_dict());trainable=[p for p in model.parameters() if p.requires_grad]
    opt=torch.optim.Adam(trainable,lr=.001 if method!='ceiling' else .008)
    W2=base['W']+np.random.default_rng(seed+1000).normal(0,noise,base['W'].shape).astype(np.float32)
    x=torch.tensor(data['x']);y=torch.tensor(data['y']);z=x@torch.tensor(W2.T);parts=[torch.tensor(np.flatnonzero(data['split']==k)) for k in range(3)]
    gen=torch.Generator().manual_seed(seed+777);tr=parts[0];fraction=.01 if method=='hint1' else .1 if method=='hint10' else 0
    labels=torch.zeros(len(x),dtype=torch.bool);n_hint=int(round(len(tr)*fraction));labels[tr[torch.randperm(len(tr),generator=torch.Generator().manual_seed(seed+333))[:n_hint]]]=True
    trace=[];best=-1;beststep=0;saved=None;start=time.perf_counter();evtime=0
    def record(step):
        nonlocal best,beststep,saved,evtime
        a=time.perf_counter();val,vg=accuracy(model,z[parts[1]],y[parts[1]],scene);test,tg=accuracy(model,z[parts[2]],y[parts[2]],scene)
        trace.append(dict(step=step,validation=val,test=test,validation_has=vg,test_has=tg,seconds=time.perf_counter()-start))
        if val>best:best=val;beststep=step;saved=copy.deepcopy(model.state_dict())
        evtime+=time.perf_counter()-a
    record(0)
    for step in range(1,2001):
        ii=tr[torch.randint(len(tr),(16,),generator=gen)];raw=model(z[ii])
        if method=='ceiling':loss=(raw-x[ii]).square().mean()
        else:
            sc,v=scores(raw,scene);pred=output_from_scores(sc,v,scene)
            if loss_kind=='num':
                # v9 action number MSE, no normalization by action count.
                num=(sc*torch.arange(sc.shape[1])).sum(1)-1
                target=torch.where(y[ii,1]>0,y[ii,1],torch.zeros_like(y[ii,1])) if scene=='maze' else y[ii,1]
                if scene=='maze':
                    target=torch.where(y[ii,1:].sum(1)>0,y[ii,1:].argmax(1).float(),torch.full_like(target,-1))
                loss=(num-target).square().mean()
                if scene=='maze':loss=loss+(v-y[ii,0]).square().mean()
            else:
                target=(y[ii,1]+1).long() if scene=='sichuan' else torch.where(y[ii,1:].sum(1)>0,y[ii,1:].argmax(1)+1,torch.zeros(len(ii),dtype=torch.long))
                loss=torch.nn.functional.cross_entropy(sc*5,target)
                if scene=='maze':loss=loss+(v-y[ii,0]).square().mean()
            if method=='l2':loss=loss+1e-3*(model.U.square().sum()+model.V.square().sum())
            if n_hint:
                # Only a fixed subset of training states has intermediate labels.
                hint=tr[labels[tr]];hi=hint[torch.randint(len(hint),(min(16,len(hint)),),generator=gen)]
                loss=loss+(model(z[hi])-x[hi]).square().mean()
        opt.zero_grad();loss.backward();torch.nn.utils.clip_grad_norm_(trainable,10);opt.step()
        if step%100==0:record(step)
        if time.perf_counter()-start>285:
            if trace[-1]['step']!=step:record(step)
            break
    elapsed=time.perf_counter()-start;final=copy.deepcopy(model.state_dict());last=trace[-1];model.load_state_dict(saved)
    selected=accuracy(model,z[parts[2]],y[parts[2]],scene)[0]
    if model.adapter:
        assert all(torch.equal(model.core.state_dict()[k],base['core'][k]) for k in base['core'])
    checkpoint=dict(selected=saved,final=final,initial=initial,W2=W2,base=f'{scene}_{seed}.base.pt',adapter=model.adapter,scene=scene)
    torch.save(checkpoint,STORE/(name+'.pt'))
    result=dict(id=name,scene=scene,seed=seed,noise=noise,method=method,loss=loss_kind,steps=step,seconds=elapsed,eval_seconds=evtime,start=trace[0]['test'],end=last['test'],selected=selected,selected_step=beststep,trace=trace,hint_count=n_hint,parameters=sum(p.numel() for p in trainable),frozen_core=model.adapter,nonfinite=any(not torch.isfinite(p).all() for p in model.parameters()))
    P.dump(path,result);print(name,step,round(result['start']*100,2),round(result['end']*100,2),round(selected*100,2),round(elapsed,2),flush=True)
    return result

def run():
    records=[]
    for scene in ['maze','sichuan']:
        data=make_data(scene)
        with torch.no_grad():
            x=torch.tensor(data['x']);got=[]
            for batch in x.split(128):
                sc,v=scores(batch,scene);got.append(output_from_scores(sc,v,scene).numpy())
            assert np.array_equal(np.concatenate(got),data['y']),(scene,'B target audit')
        for seed in SEEDS:
            base=train_core(scene,seed,data)
            for noise in NOISE:
                for method in METHODS:
                    for loss in (['input'] if method=='ceiling' else LOSSES):records.append(fit(scene,seed,noise,method,loss,data,base))
    P.dump(STORE/'summary.json',dict(records=records));report(records)

def data_manifest():
    out={}
    for scene in ['maze','sichuan']:
        d=make_data(scene);keys=[hashlib.sha256(x.tobytes()).hexdigest() for x in d['x']]
        assert len(set(keys))==len(keys)
        entry=dict(sha256=hashlib.sha256((STORE/(scene+'.data.npz')).read_bytes()).hexdigest(),states=len(keys),attempts=int(d['attempts']),splits={})
        for k,name in enumerate(['train','validation','test']):
            yy=d['y'][d['split']==k];xx=d['x'][d['split']==k]
            a=dict(states=len(yy),positive=int(sum(yy[:,0])),positive_fraction=float(yy[:,0].mean()))
            if scene=='sichuan':
                a.update(mean_tiles_positive=float((xx[yy[:,0]==1]>0).sum(1).mean()),mean_tiles_negative=float((xx[yy[:,0]==0]>0).sum(1).mean()),positive_pair_ids=len(np.unique(yy[yy[:,0]==1,1])))
                negatives=xx[yy[:,0]==0];positives=xx[yy[:,0]==1]
                assert np.array_equal(negatives>0,positives>0)
            entry['splits'][name]=a
        out[scene]=entry
    P.dump(STORE/'data_manifest.json',out);return out

def fmt(values):return f'{np.mean(values)*100:.2f} ({min(values)*100:.2f}~{max(values)*100:.2f})'
def report(records):
    lines=['# 얼린 연결망과 작은 어댑터 실측','', '원시 기록과 매 100걸음 곡선: `connections/frozen/*.json`. 가중치: 같은 이름 `.pt`. 최고점은 검증 전체 출력 일치율만으로 선택하며 같은 점수는 먼저 나온 지점을 유지합니다. 시험 점수는 선택에 쓰지 않습니다. 출발보다 나빠진 수는 되돌리기 전 끝 값 기준입니다.','', '| 부품 | 층 | 가중치 | 규칙 대조 판 수 | 어긋남 |','|---|---:|---:|---:|---:|']
    p=ROOT/'out/paths.summary.json'
    if p.exists():
        for r in json.loads(p.read_text()):lines.append(f"| {r['scene']} | {r['network']['layers']} | {r['network']['weights']} | {r['boards']} | {r['mismatches']} |")
    lines+=['','지표는 도착 가능 여부와 첫 걸음 원핫 전체, 또는 짝 존재 여부와 첫 짝 번호 전체가 모두 맞은 판 비율입니다. 원소별 정확도로 없음이 많은 비트를 부풀리지 않습니다.','']
    for scene in ['maze','sichuan']:
        data=make_data(scene)
        lines.append(f"{scene}: 중복 없는 원본 상태, 생성 후보 {int(data['attempts'])}개. "+' / '.join(f"{name} {int(sum(data['split']==i))}판, 있음 {np.mean(data['y'][data['split']==i,0])*100:.2f}%" for i,name in enumerate(['학습','검증','시험'])))
    lines+=['','W1 중간 정답 학습을 끝낸 C 자체의 시험 성능도 완전하지 않습니다. 아래 W2 결과에는 이 초기 복원 오차가 포함됩니다. 상한 열은 W2의 중간 정답 학습 비교군이며, 그 값이 낮으면 어댑터의 한계만 분리해서 판단할 수 없습니다.','', '| 장르 | W1 C 시험 % | C 중간 학습 MSE 평균 | C 가중치 및 편향 수 | 어댑터 가중치 수 |','|---|---|---|---:|---:|']
    for scene in ['maze','sichuan']:
        bases=[torch.load(STORE/f'{scene}_{seed}.base.pt',weights_only=False) for seed in SEEDS]
        d=make_data(scene)['x'].shape[1]
        lines.append(f"| {scene} | {fmt([b['test'] for b in bases])} | {np.mean([b['train_mse'] for b in bases]):.6f} | {4*d*d+3*d} | {16*d} |")
    lines+=['','| 장르 | 잡음 | 방법 | 손실 | 출발 % | 2000걸음 끝 % | 검증 선택 지점의 시험 % | 상한 % | 출발보다 나빠진 경우 n/3 |','|---|---|---|---|---|---|---|---|---|']
    for scene in ['maze','sichuan']:
        for noise in NOISE:
            ceilings=[r['selected'] for r in records if r['scene']==scene and r['noise']==noise and r['method']=='ceiling']
            for method in METHODS:
                for loss in (['input'] if method=='ceiling' else LOSSES):
                    rr=[r for r in records if r['scene']==scene and r['noise']==noise and r['method']==method and r['loss']==loss]
                    if not rr:continue
                    end=fmt([r['end'] for r in rr]) if all(r['steps']==2000 for r in rr) else '미완료 '+fmt([r['end'] for r in rr])
                    lines.append('| '+' | '.join([scene,str(noise),method,loss,fmt([r['start'] for r in rr]),end,fmt([r['selected'] for r in rr]),fmt(ceilings),f"{sum(r['end']<r['start'] for r in rr)}/{len(rr)}"] )+' |')
    lines+=['','## 설정과 한계','', 'W1은 씨앗 11, 22, 33의 정칙 직교 행렬입니다. W2=W1+N(0, sigma), 좌표당 표준편차이며 차원으로 나누지 않았습니다. C는 v8과 같은 d-2d-d ReLU 망으로 W1의 중간 정답을 2000걸음, Adam 0.008, 배치 128로 학습합니다. 어댑터는 z+UVz, 차수 8, U=0, V=N(0,1/d)입니다. 끝 행동 학습은 Adam 0.001, 배치 16, 기울기 상한 10입니다. 상한은 같은 C에서 W2의 중간 정답 전부로 Adam 0.008 학습하며 수학적 상한은 아닙니다.', '', 'l2는 0.001*(U와 V의 가중치 제곱합)을 더합니다. hint1/hint10은 고정한 학습 상태 20개/205개에만 중간 정답을 주고, 매 걸음 그 집합에서 최대 16개를 따로 뽑아 중간 MSE를 계수 1로 더합니다. 끝 손실과 중간 손실의 평균을 더하므로 1%/10%는 상태 커버리지이며 손실 계수가 아닙니다. 모든 방법에서 씨앗과 잡음별 같은 자료와 같은 초기 C를 씁니다.', '', 'num은 행동 번호 제곱오차입니다. 미로 없음=-1, 방향=0..3이며 도착 가능 비트 MSE도 더합니다. CE는 최종 첫 행동 원핫에 5를 곱한 점수로 교차 엔트로피를 구합니다. 사천성은 정수 번호 출력이지만 같은 비교를 위해 최종 선택 191개 원핫에도 CE를 적용했습니다. 미로 시작=도착은 가능=1, 방향 없음입니다.', '', 'B는 학습하지 않습니다. 전방은 정확한 양자화와 규칙입니다. 역방향만 STE: 임계는 항등, 정수 반올림은 자르기 구간 안 항등, 원핫 입력은 항등, 미로 전파 OR는 max의 기울기, 첫 방향 argmin은 softmax(-거리)의 기울기, 사천성 경로는 빈칸 합 임계 STE와 max, 같은 패 비교는 1-abs(차이)입니다. 이 대체 기울기는 정확한 이산 규칙의 미분이 아닙니다. 따라서 다른 기울기 설계에 일반화하지 않습니다.', '', '한 fit의 자발적 시간 한도는 285초이며 평가까지 포함합니다. 마지막 기록이 2000보다 작으면 표에 미완료로 표시합니다. 새 패키지 설치, 커밋, 다른 프로세스 종료 없음. OMP_NUM_THREADS=2, torch 스레드 2.', '', '부품은 기존 회로 연산만 쓴 circuit-v1입니다. library/index.json의 circuitItems에 등록했습니다. 기존 Blockly 내 블록 목록 items와 구분한 회로용 라이브러리이며 편집기 끌기는 이번 범위에서 구현하지 않았습니다.','', '## 결론 세 줄','']
    adapters=[r for r in records if r['method']=='adapter'];full=[r for r in records if r['method']=='full']
    lines.append(f"1. 얼림만으로 무너짐 방지가 보장되지는 않습니다. 끝 값 회귀: 어댑터 {sum(r['end']<r['start'] for r in adapters)}/{len(adapters)}, 전체 C 학습 {sum(r['end']<r['start'] for r in full)}/{len(full)}. 얼린 C 앞의 입력을 바꾸어도 출력은 무너질 수 있습니다.")
    hints=[r for r in records if r['method'] in ['hint1','hint10']]
    lines.append('2. 중간 정답의 필요량은 1%와 10%의 모든 셀 및 씨앗을 표에서 비교해야 합니다. '+', '.join(f"{m} 끝 평균 {np.mean([r['end'] for r in hints if r['method']==m])*100:.2f}%" for m in ['hint1','hint10'])+'. 이 두 비율만으로 최소 필요량을 확정할 수 없습니다.')
    lines.append('3. 추정: 임의의 전차수 잡음은 차수 8 보정으로 모두 되돌릴 수 없고, 긴 경로의 이산 판단을 거치는 대체 기울기가 중간 상태 복원을 보장하지 못합니다. 원인을 분리한 인과 실험은 아닙니다.')
    (ROOT/'docs/FROZEN_ADAPTER.md').write_text('\n'.join(lines)+'\n')

if __name__=='__main__':run()
