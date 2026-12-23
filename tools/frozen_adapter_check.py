#!/usr/bin/env python3
"""Recompute checkpoint metrics, selection provenance, export and bit equality."""
import os,sys,json,copy,time,hashlib
from pathlib import Path
for k in ['OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS']:os.environ[k]='2'
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'py'));sys.path.insert(0,str(ROOT/'tools'))
from hwblocks_torch import load_torch
torch = load_torch('얼린 연결망의 .pt 가중치 대조와 어댑터 회로 내보내기')
import numpy as np
import hwblocks_frozen as F
import hwblocks_paths as P
from paths_check import js

def model_from(checkpoint,state):
    d=checkpoint['W2'].shape[0];m=F.Model(F.Connector(d,d),checkpoint['adapter']);m.load_state_dict(checkpoint[state]);return m

def export(checkpoint):
    model=model_from(checkpoint,'final');d=checkpoint['W2'].shape[0];g=P.Circuit(d);prev=[f'x{i}' for i in range(d)]
    for c in g.cells:
        c.update(min=-256,max=256);c.pop('grid',None)
    def linear(prev,W,b=None):return [g.aff([[p,float(w)] for p,w in zip(prev,row)],float(b[i]) if b is not None else 0) for i,row in enumerate(W)]
    low=linear(prev,model.V.detach().numpy());delta=linear(low,model.U.detach().numpy());prev=[g.aff([[a,1],[b,1]]) for a,b in zip(prev,delta)]
    for li,layer in enumerate([model.core.layers[0],model.core.layers[2]]):
        prev=linear(prev,layer.weight.detach().numpy(),layer.bias.detach().numpy())
        if li==0:prev=[g.add('reglu',terms=[],bias=1,gate=[[p,1]],gateBias=0) for p in prev]
    raw=prev.copy();recovered=[];scene=checkpoint['scene']
    if scene=='maze':
        recovered=[g.cmp(p,g.num(.5)) for p in raw[:64]]
        for start in [64,128]:
            best=raw[start];idx=g.num(0)
            for k in range(1,64):
                use=g.cmp(raw[start+k],best,'>');idx=g.pick(use,g.num(k),idx);best=g.pick(use,raw[start+k],best)
            recovered.extend([g.cmp(idx,g.num(k),'==') for k in range(64)])
    else:
        for p in raw:
            v=g.num(0)
            for k in range(1,6):v=g.pick(g.cmp(p,g.num(k-.5)),g.num(k),v)
            recovered.append(v)
    body=json.loads((ROOT/f'library/pathfinding/{scene}.json').read_text());mapping={f'x{i}':v for i,v in enumerate(recovered)}
    for part in body['parts']:
        if part['op']=='source':continue
        p=copy.deepcopy(part);p['id']='body_'+p['id']
        for key in ['a','b','condition','yes','no','value']:
            if key in p and isinstance(p[key],str):p[key]=mapping[p[key]]
        for key in ['terms','gate']:
            if key in p:p[key]=[[mapping[a],w] for a,w in p[key]]
        mapping[part['id']]=p['id'];g.parts.append(p)
    circuit=g.done(raw+recovered+[mapping[o['value']] for o in body['outputs']],'얼린 C와 차수 8 어댑터 및 정확 B')
    circuit['learnedConnections']=[dict(kind='frozen-rank8',coreFrozen=True,rank=8)]
    return circuit

def check(require_all=True):
    start=time.perf_counter();records=[];seen=set();missing_pt=[]
    manifest=json.loads((F.STORE/'data_manifest.json').read_text())
    for scene in ['maze','sichuan']:
        data=F.make_data(scene);keys=[hashlib.sha256(x.tobytes()).digest() for x in data['x']]
        assert len(keys)==len(set(keys))
        assert hashlib.sha256((F.STORE/(scene+'.data.npz')).read_bytes()).hexdigest()==manifest[scene]['sha256']
        rule=P.maze_rule if scene=='maze' else P.sichuan_rule
        assert np.array_equal(np.array([rule(x) for x in data['x']],np.float32),data['y'])
        for k in range(3):assert float(data['y'][data['split']==k,0].mean())==.5
        with torch.no_grad():
            for batch in torch.tensor(data['x']).split(128):
                sc,v=F.scores(batch,scene);out=F.output_from_scores(sc,v,scene)
                assert np.array_equal(out.numpy(),np.array([rule(x) for x in batch.numpy()],np.float32))
    for path in sorted(F.STORE.glob('*.json')):
        if path.name=='summary.json':continue
        r=json.loads(path.read_text())
        if 'method' not in r:continue
        if not path.with_suffix('.pt').exists():
            # 가중치 .pt 는 git 에 없다(내 PC 에만 둠). 없으면 이 기록은 검사하지 못했다고 세어서 끝에 분명히 말한다.
            missing_pt.append(path.stem);continue
        data=F.make_data(r['scene']);cp=torch.load(path.with_suffix('.pt'),weights_only=False);base=torch.load(F.STORE/cp['base'],weights_only=False)
        expected=base['W']+np.random.default_rng(r['seed']+1000).normal(0,r['noise'],base['W'].shape).astype(np.float32)
        assert np.array_equal(cp['W2'],expected)
        trace=r['trace'];chosen=max(trace,key=lambda p:p['validation']);assert r['selected_step']==chosen['step']
        assert trace[-1]['step']==r['steps'];assert [p['step'] for p in trace]==list(range(0,2001,100)),r['id']
        assert not r['nonfinite'];assert r['steps']==2000
        key=(r['scene'],r['seed'],r['noise'],r['method'],r['loss']);assert key not in seen;seen.add(key)
        x=torch.tensor(data['x']);z=x@torch.tensor(cp['W2'].T);test=data['split']==2;y=torch.tensor(data['y'][test])
        for state,expected_score in [('final',r['end']),('selected',r['selected']),('initial',r['start'])]:
            model=model_from(cp,state);acc,_=F.accuracy(model,z[test],y,r['scene']);assert acc==expected_score,(r['id'],state,acc,expected_score)
            if cp['adapter']:assert all(torch.equal(model.core.state_dict()[k],base['core'][k]) for k in base['core'])
        assert r['end']==trace[-1]['test'] and r['selected']==chosen['test'] and r['start']==trace[0]['test']
        assert r['hint_count']==(20 if r['method']=='hint1' else 205 if r['method']=='hint10' else 0)
        records.append(r)
    if require_all and not missing_pt:assert len(records)==132,len(records)
    exports=[]
    # Fixed identifiers chosen before results. One export per genre.
    for scene in ['maze','sichuan']:
        name=f'{scene}_11_0.05_adapter_num';path=F.STORE/(name+'.pt')
        if not path.exists():
            assert not (require_all and not missing_pt);continue
        cp=torch.load(path,weights_only=False);c=export(cp);file=F.STORE/(name+'.circuit.json');P.dump(file,c)
        data=F.make_data(scene);ii=data['split']!=0;z=data['x'][ii]@cp['W2'].T
        py=P.evaluate(c,z,128);j=np.array(js(file,z)['outputs'],np.float32)
        assert np.array_equal(py.view(np.uint32),j.view(np.uint32)),(scene,'JS/Python raw and body bits')
        d=z.shape[1];recovered=py[:,d:2*d];body=py[:,2*d:]
        rule=P.maze_rule if scene=='maze' else P.sichuan_rule
        want=np.array([rule(x) for x in recovered],np.float32);assert np.array_equal(want,body),(scene,'recovered independent rule')
        # Torch uses BLAS accumulation; audit quantized states and body, not raw float bits.
        with torch.no_grad():
            model=model_from(cp,'final');raw=model(torch.tensor(z));q=F.quant(raw,scene).numpy();sc,v=F.scores(raw,scene);out=F.output_from_scores(sc,v,scene).numpy()
        assert np.array_equal(recovered,q),(scene,'export quantization vs torch')
        assert np.array_equal(out,body),(scene,'export B vs torch')
        exports.append(dict(id=name,state='final',boards=len(z),bit_mismatches=0,rule_mismatches=0,sha256=hashlib.sha256(file.read_bytes()).hexdigest(),adapter_norm=float(torch.linalg.vector_norm(cp['final']['U']))))
    result=dict(records=len(records),exports=exports,bit_mismatches=0,missing_pt=len(missing_pt),seconds=time.perf_counter()-start)
    P.dump(ROOT/'out/frozen.check.summary.json',result);print(json.dumps(result,ensure_ascii=False),flush=True)
    if missing_pt:
        # 끝 코드 3 = 일부 건너뜀(실패 아님). check_all.sh 가 표에 '건너뜀' 으로 적는다.
        print('건너뜀(SKIPPED): 가중치 .pt %d개가 없어 그 기록의 점수 재계산과 어댑터 회로 내보내기를 검사하지 못했습니다. 데이터, 규칙, 검사한 기록 %d개는 통과.'%(len(missing_pt),len(records)),flush=True)
        return 3
    return 0
if __name__=='__main__':sys.exit(check('--partial' not in sys.argv))
