1. **`hw_fold` 반복이 `env`를 무시하고 매번 전역 `env`만 씀**
   ```js
   for(let i=a;i<=z;i++)
     values.push(expression(b.inputs?.VALUE?.block,{...env,[f.VAR]:i},args,stack));
   ```
   - 안의 `hw_let`을 만나면 `hw_let`은 다시 `statements(...)`가 아니라 `expression(...)`을 그대로 탈 때, 같은 `hw_fold` 안에서 변수 이름이 서로 덮어쓸 수 있습니다.
   - 특히 `hw_fold` 안 문장형 `hw_let`이 아니라 값형 `hw_let`처럼 연결된 이름은 실제로 `names`에 등록될 수 없어서 “먼저 이름을 정해 주세요”가 잘못 터질 수 있습니다.
   - 의심: `hw_fold` 안에서 같은 이름의 `hw_get`을 다른 `i`에 대해 두 번 쓰는 입력에서 드러납니다.

2. **`hw_loop` 안에서 만든 `hw_let` 이름이 다음 반복에도 계속 남아 충돌/새는 것처럼 보임**
   ```js
   for(let i=a;a<=z?i<=z:i>=z;i+=a<=z?1:-1){
     statements(b.inputs?.DO?.block,{...env,[f.VAR]:i});
   }
   ```
   - `statements`가 `hw_let`을 만나면 전역 `names`에 바로 `set`만 하고, 반복 블록 안에서 정의된 이름이 그 반복 안에서만 사라지는 스코프로 처리되지 않습니다.
   - 그래서 반복 안에서 `x = i`처럼 같은 이름을 매 반복마다 새로 묶으면 두 번째 반복부터 “같은 이름을 두 번 정했습니다”가 터집니다.
   - 입력: `hw_loop` DO 안에 `hw_let NAME=x VALUE=hw_integer EXPR=i`를 넣으면 바로 재현됩니다.

3. **`hw_function` 정의는 전역에 먼저 세팅하지만, `hw_call` 확장은 이미 `functions.get(...)`이 들어 있는 상태로 진행돼 재귀가 스택으로만 막힘**
   ```js
   const def=functions.get(f.NAME);
   if(stack.includes(f.NAME))error(b,'내 블록은 자기 자신을 다시 부를 수 없습니다: '+f.NAME);
   ```
   - 스택 검사 자체는 있지만, `checkFunction` 쪽 재귀 탐지와는 별개로 동작합니다.
   - 문제는 `functions.set(...)`이 `statements` 순서에서 정의 블록을 만나는 순서대로 된다는 점입니다. 즉 “아래에 정의된 내 블록”을 위로 올 수 있는 경로가 있으면, 그 호출은 확장 중에 `functions.get(f.NAME)`이 없어서 “내 블록을 먼저 정의해 주세요”로 죽을 수 있습니다.
   - 입력: `hw_call NAME=f`를 `hw_function NAME=f`보다 y 좌표가 작은 위치에 두면 드러납니다.

4. **`hw_get` 이름 공간이 반복 번호까지 `key`에 포함돼, “같은 부품 공유” 의도와 다르게 번호별 이름으로 분기됨**
   ```js
   const key=(b,env)=>JSON.stringify([String(b.fields?.NAME||'').trim(),
     ...['I','J'].slice(0,Number(b.fields?.DIM||0)).map(n=>integer(b.fields[n],env,b))]);
   ```
   - `DIM`이 `1`이면 `I`에 반복 번호가 들어가서 `x[0]`, `x[1]`처럼 번호가 붙은 이름이 됩니다.
   - 그런데 `hw_get`도 같은 키 규칙을 쓰기 때문에, 사용자가 “번호 개수 있음”으로 묶어 놓고 같은 이름의 `hw_get`을 다른 위치에서 쓸 때, 같은 물리 wire을 꺼내야 할지 다른 번호의 물리 wire을 꺼내야 할지가 모호합니다.
   - 의심: `hw_let NAME=x DIM=1 I=i`와 `hw_get NAME=x DIM=1 I=i`가 같은 `i`에서 붙으면 같은 부품인지 확인하기 애매합니다. 실제 입력: 반복 안에서 `x[i]`를 만들고, 반복 밖에서 `x[1]`을 꺼내는 경우.

5. **`fromCircuit`의 “공유” 판정이 “2번 이상 참조”인 부품에 대해 `hw_let`을 자동으로 만들고 `hw_get`을 삽입하는데, 이게 원래 공유가 아니었던 것을 공유로 바꿀 수 있음**
   ```js
   const shared=new Set([...uses].filter(([id,n])=>n>=2).map(([id])=>id));
   ...
   if(shared.has(id)&&!defining)return {type:'hw_get',...};
   ```
   - 신경망 회로 JSON에는 “같은 부품”이 참조만 여러 번일 수 있고, Blockly에서는 복사해야 자연스럽게 그려지는 경우도 많습니다.
   - 그런데 이 방식은 참조 2개 이상인 모든 것을 자동으로 `hw_get`으로 묶기 때문에, “복사해야 할 것을 공유”로 만드는 부작용이 생깁니다.
   - 입력: 동일 부분식을 두 개 이상 참조하는 회로를 `fromCircuit`로 불러오면, 원본은 별개 복사를 원해도 편집기에는 `hw_get`만 반복 삽입됩니다.

6. **`hw_many`에서 `values`가 비면 `-1`을 반환해야 하는데, `constant(-1)`이 아니라 `hw_number` 노드만 생기고 실제 값은 `0/1`만 반환함**
   ```js
   if(f.MODE==='first'){...return out;}
   if(!values.length)return constant(f.MODE==='and'?1:0);
   ```
   - 설명에는 “없으면 -1”이라고 되어 있지만, 코드 상 `hw_many`가 입력이 없을 때 `-1`을 반환하는 경로는 `hw_fold first`에서는 있고, `hw_many`에서는 없습니다.
   - `hw_many first`와 `hw_fold first`가 빈 입력에서 동작이 달라집니다.
   - 입력: `hw_many MODE=first`, 입력 개수 0이면 반환값이 `-1`이 아니라 `0`입니다.

7. **`hw_fold`에서 `z - a > 10000` 검사 후에도 `a`가 더 큰 역방향 반복에서는 `values`가 비게 됨**
   ```js
   const a=integer(f.A,env,b),z=integer(f.B,env,b);
   offset=a;
   if(z-a>10000)error(...);
   for(let i=a;i<=z;i++)values.push(...);
   ```
   - `a > z`이면 반복이 한 번도 안 돌고 `values=[]`입니다.
   - `first` 모드에서는 `-1`을 반환하지만, `and/or` 모드에서는 `!values.length` 때문에 `1` 또는 `0`을 반환합니다.
   - `hw_fold`는 “빈 범위의 처음 참은 -1”만 명시했지, `and/or` 빈 범위에 대해선 의도와 달리 “모두 참/하나라도 참” 기본값으로 처리됩니다.
   - 입력: `hw_fold VAR=i A=3 B=1 MODE=and`를 쓰면 결과가 `1`입니다.

8. **`toCircuit` 에러 매핑에서 `originId`가 이미 덮어써진 경우, 에러 위치가 엉뚱한 원래 블록으로 바뀔 수 있음**
   ```js
   const flat=expand(...);
   try{return compileFlat(flat,inputs);}catch(e){
     const b=flat.getAllBlocks().find(b=>b.id===e.blockId);
     if(b)e.blockId=b.originId; throw e;
   }
   ```
   - `expand` 안에서 `error()`가 `e.blockId = b?.id`를 넣을 때, `b`가 가상 블록이면 `id`는 `expanded...`입니다.
   - 그런데 `compileFlat`이 직접 던진 에러는 이미 `b.originId||b.id`를 쓰는 쪽으로 고쳤지만, `expand` 쪽 에러는 `originId`가 아직 세팅되기 전 단계에서 날 수도 있습니다.
   - 이 경우 `find`가 실패하거나, 같은 `originId`를 가진 가상 블록 여러 개 중 마지막 것을 고를 수 있어 원래 경고 위치가 달라집니다.
   - 의심: `expand` 단계에서 이름 중복 오류가 난 뒤 `toCircuit`로 넘길 때 오류가 다른 `hw_let`을 가리키는 입력.