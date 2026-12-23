// The guide, editor and downloadable workspaces use the same templates.
(function(root){
  'use strict';
  const literal = VALUE=>({type:'hw_number',fields:{VALUE}});
  const sockets={
    emit:{VALUE:0},set:{VALUE:0},change:{VALUE:1},
    plus:{A:0,B:0},minus:{A:0,B:0},times:{A:1,B:1},divide:{A:10},
    gt:{A:0,B:50},lt:{A:0,B:50},eq:{A:0,B:0}
  };
  function template(key) {
    const block={type:'hw_'+key};
    if(sockets[key])block.inputs=Object.fromEntries(Object.entries(sockets[key]).map(([k,v])=>[k,{shadow:literal(v)}]));
    return block;
  }
  function createLessons(){
    const wire=(key,inputs={},fields={})=>{
      const b=template(key);
      b.fields=fields;
      for(const [name,v] of Object.entries(inputs)){
        b.inputs??={};
        b.inputs[name]=typeof v==='number'?{shadow:literal(v)}:{...b.inputs[name],block:v};
      }
      return b;
    };
    const stack=(...parts)=>{
      parts.forEach((b,i)=>{if(i+1<parts.length)b.next={block:parts[i+1]};});
      return parts[0];
    };
    const ref=()=>wire('var',{},{NAME:'점수'});
    const send=VALUE=>wire('emit',{VALUE},{NAME:'결과'});
    const sensor=NAME=>wire('sensor',{},{NAME});
    const score=wire('set',{VALUE:0},{NAME:'점수'});
    const change=wire('change',{VALUE:2},{NAME:'점수'});
    const count=wire('repeat',{DO:change},{TIMES:3});
    const above=wire('gt',{A:sensor('신호'),B:50});
    const choose=(COND,NAME='결과')=>wire('ifelse',{COND,DO:wire('emit',{VALUE:1},{NAME}),ELSE:wire('emit',{VALUE:0},{NAME})});
    const weak=wire('lt',{A:sensor('체력'),B:30});
    const stock=wire('gt',{A:sensor('물약'),B:0});
    const need=wire('both',{A:weak,B:stock});
    const memory=(inputs={})=>wire('memory',inputs,{NAME:'누적',INITIAL:0,MIN:0,MAX:99999,INTEGER:true,GRID:''});
    const saved=memory({NEXT:wire('plus',{A:memory(),B:1})});
    const items=[
      {id:'sum',file:'01-add.json',title:'두 수 더하기',kind:'숫자',intro:'7과 5를 더해서 12를 출력해요.',
       script:[send(wire('plus',{A:7,B:5}))],
       steps:['이벤트에서 깃발을 끌어 놓으세요. 입출력의 파란 출력 블록을 깃발 바로 밑에 붙이세요.',
       '연산에서 초록색 더하기를 꺼내 파란 블록의 흰 숫자 위에 놓으세요. 흰 칸을 눌러 7과 5를 쓰세요.',
       '초록 깃발이나 위쪽 실행을 누르세요. 출력 표의 값이 12인지 보세요.'],
       touch:'블록 추가 → 깃발 → 다음 블록 붙이기 → 파란 출력 → 출력할 값에 식 넣기 → 더하기. 왼쪽에 7, 오른쪽에 5를 쓰고 창을 닫으세요.',
       test:'편집으로 돌아가서 5를 8로 바꾸세요.',answer:'12 → 15',tip:'둥근 흰 칸에는 숫자를 직접 쓰거나 다른 계산 블록을 끼울 수 있어요.'},
      {id:'threshold',file:'02-condition.json',title:'신호에 따라 선택하기',kind:'조건',intro:'신호가 50보다 클 때만 1을 보내요.',
       script:[choose(above)],
       steps:['깃발 아래에 제어 → 만약 … 아니면을 붙이세요. 만약 바로 뒤의 여섯 모서리가 있는 빈칸을 찾으세요.',
       '연산의 초록색 0 > 50을 그 칸에 끼우세요. 왼쪽 0 위에 입출력 → 입력 신호를 놓으세요. 오른쪽은 50으로 두세요.',
       '위쪽 안에는 출력 1, 아니면 아래쪽 안에는 같은 이름의 출력 0을 붙이세요. 실행한 뒤 신호를 바꾸고 한 틱을 누르세요.'],
       touch:'만약 … 아니면의 편집 창에서 조건 연결 → 초록색 > → 왼쪽 값에 식 넣기 → 입력 신호를 고르세요. 상위 블록을 두 번 눌러 참일 때와 거짓일 때에 출력을 하나씩 연결하세요.',
       test:'신호에 50을 넣고 한 틱, 51을 넣고 다시 한 틱을 누르세요.',answer:'50이면 0 · 51이면 1',tip:'>는 왼쪽 수가 더 큰지 묻습니다. 같은 값은 거짓입니다. 숫자 50 하나만으로는 조건을 채울 수 없어요.'},
      {id:'score',file:'03-repeat.json',title:'반복으로 점수 더하기',kind:'반복',intro:'한 번 실행하는 동안 2를 세 번 더해요.',
       script:[score,count,send(ref())],
       steps:['깃발 아래에 변수 → 점수를 0으로 정하기를 붙이세요.',
       '그 아래에 제어 → 반복하기를 붙이고 횟수를 3으로 바꾸세요. 안쪽 홈에 변수 → 점수를 2만큼 바꾸기를 넣으세요.',
       '반복 블록 바깥 아래에 출력을 붙이고 둥근 점수 블록을 출력의 숫자 칸에 끼우세요. 실행하면 6이 나옵니다.'],
       touch:'다음 블록 붙이기로 명령을 잇고 반복할 명령 연결로 안쪽에 넣으세요. 횟수를 고쳤다면 변경 적용을 먼저 누르세요.',
       test:'반복 횟수를 3에서 5로 바꿔 실행하세요.',answer:'6 → 10',tip:'한 틱은 전체 명령을 한 번 실행하는 단위입니다. 다음 틱에서 이 점수는 다시 0부터 계산해요.'},
      {id:'potion',file:'04-potion.json',title:'물약 사용을 제안할 때',kind:'두 조건',intro:'체력이 30 미만이고 물약이 있을 때 1을 보내요.',
       script:[choose(need,'물약 사용 제안')],
       steps:['두 번째 예제처럼 만약 … 아니면과 두 출력을 준비하세요. 조건 칸에 연산 → 그리고를 놓으세요.',
       '왼쪽에는 체력 < 30, 오른쪽에는 물약 > 0을 넣으세요. 입력 신호 블록의 이름을 각각 체력, 물약으로 고쳐야 따로 입력할 수 있습니다.',
       '실행한 뒤 체력과 물약을 바꾸고 한 틱을 누르세요. 두 조건이 모두 맞을 때만 제안 값이 1입니다. 실제 물약은 소모되지 않아요.'],
       touch:'조건 연결 → 그리고를 고르세요. 왼쪽 값 연결과 오른쪽 값 연결에서 비교 블록을 하나씩 선택하세요. 이름을 고친 뒤에는 변경 적용을 누르세요.',
       test:'체력과 물약을 (29, 1), (30, 1), (29, 0) 순으로 넣으세요.',answer:'1 → 0 → 0',tip:'두 입력은 0부터 100까지 정수입니다. 입력을 바꾼 뒤 한 틱을 눌러야 출력이 갱신됩니다.'},
      {id:'memory',file:'05-memory.json',title:'점수를 다음 틱까지 기억하기',kind:'회로 부품',intro:'실행할 때마다 지난 점수에 1을 더해 저장해요.',
       script:[send(saved)],
       steps:['예제 열기를 누른 뒤 실행하세요. 아래의 현재 칸과 다음 칸을 보세요. 처음에는 0을 출력하고 다음 값으로 1을 저장합니다.',
       '한 틱을 두 번 누르세요. 출력이 1, 2로 올라갑니다. 처음으로를 누르고 한 틱을 누르면 다시 0입니다.',
       '편집으로 돌아가세요. 이름이 누적인 두 기억 블록은 저장 공간 한 곳을 함께 씁니다. 안쪽은 지금 값을 읽고 바깥쪽의 다음 칸만 새 값을 씁니다.'],
       touch:'큰 회로는 화면 아래 확대 버튼이나 블록 목록으로 살펴보세요. 회로 부품 → 기억에서 같은 블록을 찾을 수 있습니다.',
       test:'더하기의 1을 2로 바꿔 실행하고 한 틱을 두 번 누르세요.',answer:'0 → 2 → 4',tip:'안쪽 기억의 다음 칸과 두 기억 블록의 조건 칸은 비워 두세요. 같은 이름의 처음값, 범위와 정수 설정은 일치해야 합니다.'}
    ];
    return items.map(({script,...item})=>{
      const first=stack(wire('start'),...script);
      first.x=40;first.y=55;
      const data={title:item.title,blocks:{languageVersion:0,blocks:[first]}};
      return {...item,data};
    });
  }
  const api={template,items:createLessons()};
  if(typeof module!=='undefined' && module.exports)module.exports=api;
  else root.HWLessons=api;
})(globalThis);
