/* 포트 규격과 증명 가능한 맞춤 연결. 회로에는 기존 연산만 저장한다. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HWPorts=factory();})(globalThis,function(){
  'use strict';
  const bool={kind:'bool',min:0,max:1,grid:1};
  function normalize(s){if(s.kind==='bool')return {...bool,...s};if(s.kind==='index')return {min:0,max:s.n-1,grid:1,...s};return {...s,...(s.min!==undefined?{min:Math.fround(s.min)}:{}),...(s.max!==undefined?{max:Math.fround(s.max)}:{})};}
  function validate(s){if(!s||!['bool','int','index','onehot','real'].includes(s.kind))throw Error('포트 종류를 확인하세요. 참거짓, 정수, 번호, 원핫, 실수만 됩니다.');if(['index','onehot'].includes(s.kind)&&!(Number.isInteger(s.n)&&s.n>=1&&s.n<=100))throw Error('번호와 원핫 개수는 1..100 정수로 적어 주세요.');const q=normalize(s);if(!['onehot'].includes(q.kind)&&!(Number.isFinite(q.min)&&Number.isFinite(q.max)&&q.min<=q.max))throw Error('포트 아래와 위를 유한한 범위로 적어 주세요.');if(q.kind==='int'&&!(Number.isInteger(q.min)&&Number.isInteger(q.max)))throw Error('정수 포트 양 끝은 정수로 적어 주세요.');if(q.threshold!==undefined&&!Number.isSafeInteger(q.threshold))throw Error('문턱은 안전한 정수로 적어 주세요.');return q;}
  function fromFact(q){return {kind:q.grid>=1?(q.min>=0&&q.max<=1?'bool':'int'):'real',min:q.min,max:q.max,grid:q.grid};}
  function compatible(a,b){a=normalize(a);b=normalize(b);if(b.kind==='onehot')return a.kind==='onehot'&&a.n===b.n;if(a.kind==='onehot'||a.kind==='vector')return false;return a.min>=b.min&&a.max<=b.max&&(!['int','index','bool'].includes(b.kind)||a.grid>=1);}
  // fastAdapters(기본 꺼짐): 같은 값을 더 얕은 망으로 낸다. 값 -> 값 표(index 연산)는 번호를 [0, 크기-1] 로 붙들어 읽으므로 자르기 겸용이다.
  // 표에 서로 다른 상수가 TABLE_MAX 개를 넘거나 정수 격자가 아니면 건드리지 않고 예전 연산을 쓴다(예전 자르기가 뉴런 12개라 표는 그보다 커지지 않게 한다).
  // 결과 범위(facts)는 예전과 같게 맞춘다.
  const TABLE_MAX=10,LIST_MAX=4096,SAFE=2**23;
  function fastTools(api){const num=x=>api.constant?api.constant(x):api.add({op:'constant',value:x});
    const shift=(v,k)=>k===0?v:api.add({op:'affine',terms:[[v,1]],bias:-k});
    const table=(index,values)=>values.every(x=>x===values[0])?num(values[0]):api.add({op:'index',index,candidates:values.map(num)});
    return {num,shift,table};}
  const intSource=a=>a.grid===1&&Number.isInteger(a.min)&&Number.isInteger(a.max)&&Math.abs(a.min)<SAFE&&Math.abs(a.max)<SAFE;
  function fastToBool(v,a,t,api){if(!intSource(a))return;const k=t.threshold??1;if(Math.abs(k)>=SAFE/2)return;const T=fastTools(api);
    return api.add({op:'index',index:T.shift(v,k-1),candidates:[T.num(0),T.num(1)]});}
  function fastToOnehot(v,a,t,api){if(!intSource(a)||a.max+1>LIST_MAX)return;const T=fastTools(api);
    return Array.from({length:t.n},(_,i)=>T.table(v,Array.from({length:a.max+1},(_,p)=>+(p===i))));}
  function fastClip(v,a,t,api){const T=fastTools(api),low=a.min<t.min,high=a.max>t.max,finite=Number.isFinite(a.min)&&Number.isFinite(a.max);
    if(finite&&a.max<=t.min)return T.num(t.min);
    if(finite&&a.min>=t.max)return T.num(t.max);
    if(intSource(a)){
      const clip=x=>Math.min(Math.max(x,t.min),t.max),L=Math.max(t.min,a.min),H=Math.min(t.max,a.max);
      // 번호가 표 양 끝에서 붙들리는 읽기: 목표 범위 안의 값마다 칸 하나
      if(Number.isInteger(L)&&Number.isInteger(H)&&H-L+1<=TABLE_MAX)return T.table(T.shift(v,L),Array.from({length:H-L+1},(_,j)=>L+j));
      // 목표 끝이 정수가 아니면 보내는 쪽 값마다 칸 하나(서로 다른 상수 수로 크기를 잰다)
      if(a.max-a.min+1<=LIST_MAX){const vals=Array.from({length:a.max-a.min+1},(_,j)=>clip(a.min+j));if(new Set(vals).size<=TABLE_MAX)return T.table(T.shift(v,a.min),vals);}}
    if(low&&!high)return api.add({op:'max',a:v,b:T.num(t.min)});
    if(high&&!low)return api.add({op:'min',a:v,b:T.num(t.max)});}
  function adapt(v,target,api){
    const t=validate(target),a=api.spec(v),scalar=x=>!Array.isArray(x);
    if(compatible(a,t)&&!t.map&&t.threshold===undefined)return v;
    if(!api.enabled)api.fail('포트 규격이 다릅니다. 자동 연결이 꺼져 있습니다.');
    const num=x=>api.add({op:'constant',value:x}),cmp=(x,y,r)=>api.add({op:'compare',a:x,b:y,relation:r});
    let result,kind;
    if(a.kind==='onehot'&&['index','int'].includes(t.kind)&&t.min<=0&&t.max>=a.n-1){result=api.add({op:'affine',terms:v.map((id,i)=>[id,i]),bias:0});api.tag(result,{kind:'index',n:a.n,min:0,max:a.n-1,grid:1});kind='원핫 -> 번호';}
    else if(t.kind==='onehot'&&scalar(v)&&a.grid>=1&&a.min>=0&&a.max<t.n){result=api.fast?fastToOnehot(v,a,t,api):undefined;if(!result)result=Array.from({length:t.n},(_,i)=>cmp(v,num(i),'=='));api.tag(result,{kind:'onehot',n:t.n});kind='번호 -> 원핫';}
    else if(t.kind==='bool'&&scalar(v)&&a.grid>=1){result=api.fast?fastToBool(v,a,t,api):undefined;if(result===undefined)result=cmp(v,num(t.threshold??1),'>=');kind='정수 -> 참거짓';}
    else if(t.map&&scalar(v)&&Number.isFinite(a.min)&&Number.isFinite(a.max)&&a.min<a.max){
      const scale=(t.max-t.min)/(a.max-a.min),shift=t.min-a.min*scale;
      // 정수 격자의 모든 값에서 곱과 덧셈이 정확한 범위만 허용한다.
      const grid=a.grid&&Math.min(a.grid*Math.abs(scale),lowPower(shift));
      if(!(scale>0&&Number.isInteger(Math.log2(scale))&&Math.fround(scale)===scale&&Math.fround(shift)===shift&&grid>=2**-149&&Math.max(Math.abs(a.min*scale),Math.abs(a.max*scale),Math.abs(t.min),Math.abs(t.max))<=2**24*grid))api.fail('범위 배율을 정확히 증명할 수 없습니다. 2의 거듭제곱 배율과 정확한 격자가 필요합니다.');
      result=api.add({op:'affine',terms:[[v,scale]],bias:shift});kind='범위 배율과 옮기기';
    }else if(scalar(v)&&!['onehot','vector'].includes(t.kind)&&a.kind!=='onehot'&&(!['bool','int','index'].includes(t.kind)||a.grid>=1)&&Number.isFinite(t.min)&&Number.isFinite(t.max)){
      if(api.strictRange)api.fail('범위 밖 값이 조용히 잘립니다(원래 '+a.min+'~'+a.max+', 받는 쪽 '+t.min+'~'+t.max+'). 받는 쪽 범위를 넓히거나 map:true 로 배율을 요청하세요.');
      result=api.fast?fastClip(v,a,t,api):undefined;if(result===undefined)result=api.add({op:'clamp',value:v,low:t.min,high:t.max});kind='범위 자르기';
    }else api.fail('이 규격으로 정확히 바꿀 수 없습니다. 실수는 원핫이나 정수 번호로 추측해서 바꾸지 않습니다.'+(t.kind==='bool'&&scalar(v)?' (받은 값이 정수가 아닌 실수('+a.min+'~'+a.max+')라서 참거짓 자리에 못 넣습니다. 해결: 그 입력 선언에 정수=참을 적거나, 크다(x, 0) 처럼 비교로 0/1 을 만들어 넣으세요)':''));
    api.record(kind,a,t);return result;
  }
  function lowPower(x){if(!x)return Infinity;let p=2**Math.floor(Math.log2(Math.abs(x)));while(x%p!==0)p/=2;return p;}
  return {bool,normalize,validate,fromFact,compatible,adapt};
});
