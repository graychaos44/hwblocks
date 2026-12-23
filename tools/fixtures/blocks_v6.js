/* 한국어 블록과 회로 JSON 변환. */
(function (root) {
  'use strict';
  const B = root.Blockly;
  function value(block, name, label) { block.appendValueInput(name).setCheck('Number').appendField(label); }
  function num(x = 0) { return new B.FieldNumber(x); }
  function text(x) { return new B.FieldTextInput(x); }
  function finish(block, color, tip) { block.setOutput(true, 'Number'); block.setColour(color); block.setTooltip('망에서: ' + tip); }
  B.Blocks.hw_input = {init() {
    this.appendDummyInput().appendField('입력 칸').appendField(text('입력'), 'NAME');
    this.appendDummyInput().appendField('최소').appendField(num(0), 'MIN').appendField('최대').appendField(num(1), 'MAX');
    this.appendDummyInput().appendField('처음값').appendField(num(0), 'INITIAL').appendField('정수').appendField(new B.FieldCheckbox('FALSE'), 'INTEGER');
    this.appendDummyInput().appendField('격자 걸음 선택').appendField(text(''), 'GRID');
    finish(this, 205, '입력 원천 칸이 됩니다. 같은 이름은 같은 값을 읽습니다.');
  }};
  B.Blocks.hw_number = {init() {
    this.appendDummyInput().appendField('숫자').appendField(num(0), 'VALUE'); finish(this, 240, 'f32 상수입니다.');
  }};
  B.Blocks.hw_arithmetic = {
    init() {
      this.count_ = 2; this.gateCount_ = 1;
      this.appendDummyInput('HEADER').appendField('계산').appendField(new B.FieldDropdown([
        ['더하기', 'add'], ['빼기', 'subtract'], ['수 곱하기', 'scale'], ['곱하기 두 값', 'multiply'],
        ['가중합', 'affine'], ['곱렐루', 'reglu'], ['최소', 'min'], ['최대', 'max'], ['절댓값', 'abs'], ['자르기', 'clamp'], ['나누기 상수', 'divide']
      ], mode => { this.shape(mode); return mode; }), 'MODE');
      this.shape('add'); finish(this, 260, '가중합 행이 됩니다.');
      this.setTooltip(() => '망에서: ' + ({add:'가중합 한 행입니다.',subtract:'음수 계수를 가진 가중합 한 행입니다.',scale:'상수 계수의 가중합 한 행입니다.',multiply:'곱렐루 두 개와 가중합입니다.',affine:'항 순서를 보존하는 가중합 한 행입니다.',reglu:'가중합에 문 값의 양수 부분을 곱합니다.',min:'비교 망과 표읽기로 작은 값을 복사합니다.',max:'비교 망과 표읽기로 큰 값을 복사합니다.',abs:'양수와 음수 렐루를 더합니다.',clamp:'최대와 최소 망으로 아래와 위 사이를 고릅니다.',divide:'2의 거듭제곱 역수를 가진 가중합입니다.'}[this.getFieldValue('MODE')]));
    },
    shape(mode) {
      // 드롭다운을 제외한 입력을 바꾼다. 사용자가 모드를 바꿀 때 연결은 분리된다.
      for (const input of [...this.inputList]) if (input.name !== 'HEADER') this.removeInput(input.name);
      if (mode === 'affine' || mode === 'reglu') {
        this.appendDummyInput('BIAS_LINE').appendField('편향').appendField(num(0), 'BIAS');
        for (let i = 0; i < this.count_; i++) this.appendValueInput('A' + i).setCheck('Number').appendField('항 ' + (i + 1) + ' 계수').appendField(num(1), 'W' + i);
        if (mode === 'reglu') {
          this.appendDummyInput('GATE_LINE').appendField('문 편향').appendField(num(0), 'GATE_BIAS');
          for (let i = 0; i < this.gateCount_; i++) this.appendValueInput('G' + i).setCheck('Number').appendField('문항 ' + (i + 1) + ' 계수').appendField(num(1), 'GW' + i);
        }
      } else {
        value(this, 'A', '값 A');
        if (mode === 'abs') return;
        if (mode === 'clamp') { this.appendDummyInput('BOUNDS').appendField('아래').appendField(num(0),'LOW').appendField('위').appendField(num(1),'HIGH'); return; }
        if (mode === 'divide') { this.appendDummyInput('DIVISOR_LINE').appendField('나눌 수').appendField(num(2),'DIVISOR'); return; }
        if (mode === 'scale') this.appendDummyInput('SCALE_LINE').appendField('곱할 수').appendField(num(1), 'SCALE');
        else value(this, 'B', '값 B');
      }
    },
    saveExtraState() { return {mode: this.getFieldValue('MODE'), count: this.count_, gateCount: this.gateCount_}; },
    loadExtraState(s) {
      this.count_ = Math.max(0, Math.min(100, s.count ?? 2)); this.gateCount_ = Math.max(0, Math.min(100, s.gateCount ?? 1));
      this.setFieldValue(s.mode, 'MODE'); this.shape(s.mode);
    },
    customContextMenu(options) {
      const mode = this.getFieldValue('MODE');
      if (!['affine', 'reglu'].includes(mode)) return;
      const resize = (key, delta) => {
        const children = new Map(this.inputList.filter(i => i.connection).map(i => [i.name, i.connection.targetBlock()]));
        const fields = {};
        for (const i of this.inputList) for (const field of i.fieldRow) if (field.name) fields[field.name] = field.getValue();
        if (key === 'count') this.count_ = Math.max(0, Math.min(100, this.count_ + delta));
        else this.gateCount_ = Math.max(0, Math.min(100, this.gateCount_ + delta));
        this.shape(mode);
        for (const [name, v] of Object.entries(fields)) if (name !== 'MODE' && this.getField(name)) this.setFieldValue(v, name);
        for (const [name, child] of children) if (child && this.getInput(name)) this.getInput(name).connection.connect(child.outputConnection);
      };
      for (const [label, key] of [['항', 'count'], ...(mode === 'reglu' ? [['문항', 'gateCount']] : [])]) {
        options.push({text: label + ' 추가', enabled: true, callback: () => resize(key, 1)});
        options.push({text: label + ' 지우기', enabled: this[key === 'count' ? 'count_' : 'gateCount_'] > 0, callback: () => resize(key, -1)});
      }
    }
  };
  B.Blocks.hw_decision = {
    init() {
      this.appendDummyInput('HEADER').appendField('판단').appendField(new B.FieldDropdown([
        ['크다 >', '>'], ['크거나 같다 >=', '>='], ['같다 ==', '=='], ['그리고 0/1', 'and'], ['또는 0/1', 'or'], ['아니다 0/1', 'not'], ['만약이면 고르기', 'select'], ['비트반올림', 'boolean']
      ], mode => { this.shape(mode); return mode; }), 'MODE');
      this.shape('>'); finish(this, 290, '비교 결과는 0 또는 1입니다.');
      this.setTooltip(() => '망에서: ' + ({and:'0/1 곱렐루입니다. 결과도 0/1입니다.',or:'두 비트의 합에서 곱을 뺍니다. 결과도 0/1입니다.',not:'1에서 비트를 뺍니다. 결과도 0/1입니다.',select:'곱렐루 두 개와 가중합으로 분기를 고릅니다.',boolean:'f32 비트반올림 행입니다.'}[this.getFieldValue('MODE')] || '차이와 렐루로 비교합니다. 허용 폭 e를 비워 두면 정확합니다. 넣으면 아주 가까운 두 값은 정확한 답과 다를 수 있습니다. 결과는 0/1입니다.'));
    },
    shape(mode) {
      for (const input of [...this.inputList]) if (input.name !== 'HEADER') this.removeInput(input.name);
      if (['>', '>=', '=='].includes(mode)) this.appendDummyInput('EPSILON_LINE').appendField('허용 폭 e 선택').appendField(text(''), 'EPSILON');
      if (mode === 'select') { value(this, 'C', '조건 0/1'); value(this, 'A', '참이면'); value(this, 'B', '아니면'); }
      else { value(this, 'A', mode === 'boolean' ? '반올림할 값 0..1' : '값 A'); if (!['boolean','not'].includes(mode)) value(this, 'B', '값 B'); }
    },
    saveExtraState() { return {mode: this.getFieldValue('MODE')}; },
    loadExtraState(s) { this.setFieldValue(s.mode, 'MODE'); this.shape(s.mode); }
  };
  B.Blocks.hw_table = {
    init() {
      this.count_ = 3; value(this, 'INDEX', '목록에서 0부터 n번째'); this.shape();
      finish(this, 170, 'floor(번호)로 읽습니다. 범위 밖이면 가까운 끝값입니다. 후보 수는 오른쪽 버튼 메뉴에서 바꿉니다.');
    },
    shape() {
      for (const i of [...this.inputList]) if (i.name !== 'INDEX') this.removeInput(i.name);
      for (let i = 0; i < this.count_; i++) value(this, 'V' + i, '후보 ' + i);
    },
    saveExtraState() { return {count: this.count_}; },
    loadExtraState(s) { this.count_ = Math.max(1, Math.min(100, s.count)); this.shape(); },
    customContextMenu(options) {
      for (const delta of [1, -1]) options.push({text: delta > 0 ? '후보 추가' : '후보 지우기', enabled: delta > 0 || this.count_ > 1, callback: () => {
        const children = new Map(this.inputList.filter(i => i.connection).map(i => [i.name, i.connection.targetBlock()]));
        this.count_ += delta; this.shape();
        for (const [name, child] of children) if (child && this.getInput(name) && !this.getInput(name).connection.targetBlock()) this.getInput(name).connection.connect(child.outputConnection);
      }});
    }
  };
  B.Blocks.hw_memory = {init() {
    this.appendDummyInput().appendField('기억 칸').appendField(text('기억'), 'NAME').appendField('처음값').appendField(num(0), 'INITIAL');
    this.appendDummyInput().appendField('최소').appendField(num(-3.4028234663852886e38), 'MIN').appendField('최대').appendField(num(3.4028234663852886e38), 'MAX');
    this.appendDummyInput().appendField('정수').appendField(new B.FieldCheckbox('FALSE'), 'INTEGER');
    this.appendDummyInput().appendField('격자 걸음 선택').appendField(text(''), 'GRID');
    value(this, 'NEXT', '다음 틱에 (읽기만 할 때는 비움)'); finish(this, 35, '기억 원천과 다음값 선이 됩니다. 이름마다 다음값은 한 곳에서 연결합니다.');
  }};
  B.Blocks.hw_output = {init() {
    this.appendDummyInput().appendField('출력').appendField(text('결과'), 'NAME'); value(this, 'VALUE', '값');
    this.setColour(120); this.setTooltip('망에서: 밖으로 내보내는 출력 wire가 됩니다.');
  }};

  B.Blocks.hw_direction = {init() {
    this.appendDummyInput().appendField('방향 입력 원핫').appendField(text('방향'),'NAME');
    this.appendDummyInput().appendField('칸 개수').appendField(new B.FieldNumber(4,1,100,1),'N').appendField('읽을 칸 0부터').appendField(new B.FieldNumber(0,0,99,1),'INDEX');
    finish(this,205,'원핫으로 선언한 입력 원천 묶음입니다. 정확히 하나만 1이며 고른 칸을 읽습니다.');
  }};
  function statement(b, tip) {
    b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(65); b.setTooltip('망에서: ' + tip);
  }
  function address(b) {
    b.appendDummyInput().appendField('이름').appendField(text('값'),'NAME')
      .appendField('번호 개수').appendField(new B.FieldDropdown([['없음','0'],['하나','1'],['둘','2']]),'DIM')
      .appendField('번호').appendField(text('0'),'I').appendField('번호 둘').appendField(text('0'),'J');
  }
  B.Blocks.hw_let={init(){address(this);value(this,'VALUE','=');statement(this,'식을 한 번 만들고 이름으로 같은 부품을 나눠 씁니다.');}};
  B.Blocks.hw_get={init(){address(this);this.appendDummyInput().appendField('꺼내기');finish(this,65,'이름에 붙인 같은 부품 wire를 읽습니다. 복사하지 않습니다.');}};
  B.Blocks.hw_loop={init(){
    this.appendDummyInput().appendField(text('i'),'VAR').appendField('를').appendField(num(0),'A').appendField('부터').appendField(num(3),'B').appendField('까지 반복');
    this.appendStatementInput('DO').appendField('할 일');statement(this,'양 끝을 포함해 정수마다 안의 블록을 컴파일 때 펼칩니다.');
  }};
  B.Blocks.hw_integer={init(){this.appendDummyInput().appendField('컴파일 정수 식').appendField(text('i'),'EXPR');finish(this,65,'반복 번호와 상수의 덧셈, 곱셈을 컴파일 때 계산한 상수입니다.');}};
  B.Blocks.hw_group={init(){
    this.appendDummyInput().appendField('입력 칸 묶음').appendField(text('판'),'NAME').appendField('행').appendField(num(6),'ROWS').appendField('열').appendField(num(7),'COLS');
    this.appendDummyInput().appendField('최소').appendField(num(-1),'MIN').appendField('최대').appendField(num(1),'MAX').appendField('처음값').appendField(num(0),'INITIAL').appendField('정수').appendField(new B.FieldCheckbox('TRUE'),'INTEGER');
    statement(this,'행과 열 순서로 입력 원천 칸을 만듭니다. 번호는 0부터입니다.');
  }};
  B.Blocks.hw_cell={init(){this.appendDummyInput().appendField('입력 묶음').appendField(text('판'),'NAME').appendField('행').appendField(text('r'),'I').appendField('열').appendField(text('c'),'J');finish(this,205,'컴파일 때 정한 좌표의 입력 원천 wire를 읽습니다.');}};
  B.Blocks.hw_function={init(){this.appendDummyInput().appendField('내 블록').appendField(text('계산'),'NAME').appendField('매개 쉼표로').appendField(text('a,b'),'PARAMS');value(this,'VALUE','결과');this.setColour(330);this.setTooltip('망에서: 부르는 곳마다 결과 식을 펼칩니다. 재귀는 오류입니다.');}};
  B.Blocks.hw_arg={init(){this.appendDummyInput().appendField('매개').appendField(text('a'),'NAME');finish(this,330,'부르는 곳에서 연결한 식의 wire입니다.');}};
  B.Blocks.hw_call={init(){this.appendDummyInput().appendField('내 블록 부르기').appendField(text('계산'),'NAME');this.count_=2;this.shape();finish(this,330,'내 블록 결과 식을 컴파일 때 펼칩니다.');},
    shape(){for(const i of [...this.inputList])if(i.name.startsWith('V'))this.removeInput(i.name);for(let i=0;i<this.count_;i++)value(this,'V'+i,'매개 '+(i+1));},
    saveExtraState(){return {count:this.count_};},loadExtraState(s){this.count_=Math.max(0,Math.min(100,s.count));this.shape();},
    customContextMenu(options){resizeMenu(this,options);}};
  B.Blocks.hw_many={init(){this.appendDummyInput().appendField(new B.FieldDropdown([['여러 입력 그리고','and'],['여러 입력 또는','or'],['처음 참인 번호','first']]),'MODE');this.count_=3;this.shape();finish(this,290,'그리고와 또는은 균형 이진 망, 처음 참인 번호는 고르기 망입니다. 없으면 -1입니다.');},
    shape:B.Blocks.hw_call.shape,saveExtraState:B.Blocks.hw_call.saveExtraState,loadExtraState:B.Blocks.hw_call.loadExtraState,customContextMenu:B.Blocks.hw_call.customContextMenu};
  B.Blocks.hw_fold={init(){this.appendDummyInput().appendField('번호 목록').appendField(text('i'),'VAR').appendField('를').appendField(text('0'),'A').appendField('부터').appendField(text('6'),'B').appendField('까지').appendField(new B.FieldDropdown([['모두 참','and'],['하나라도 참','or'],['처음 참인 번호','first']]),'MODE');value(this,'VALUE','각 조건');finish(this,290,'번호마다 조건을 펼쳐 균형 논리 망 또는 고르기 망으로 만듭니다. 빈 범위의 처음 참은 -1입니다.');}};
  function resizeMenu(b,options){for(const d of [1,-1])options.push({text:d>0?'입력 추가':'입력 지우기',enabled:d>0?b.count_<100:b.count_>0,callback(){const children=b.inputList.filter(i=>i.connection).map(i=>[i.name,i.connection.targetBlock()]);b.count_+=d;b.shape();for(const [n,c]of children)if(c&&b.getInput(n))b.getInput(n).connection.connect(c.outputConnection);}});}

  // 편집기 저장 형식에서 매크로를 펼친다. 가상 블록 객체 공유가 wire 공유를 보존한다.
  function expand(state) {
    let serial=0,steps=0;const all=[],roots=[],names=new Map(),groups=new Map(),functions=new Map();
    const error=(b,m)=>{const e=new Error(m);e.blockId=b?.id;throw e;};
    function integer(expr,env,b){
      const tokens=String(expr).match(/[가-힣A-Za-z_][가-힣A-Za-z_0-9]*|\d+|[()+*\-]|\S/g)||[];let k=0;
      function atom(){let t=tokens[k++],v;if(t==='-')v=-atom();else if(t==='('){v=sum();if(tokens[k++]!==')')error(b,'번호 식의 괄호를 확인하세요.');}else if(/^\d+$/.test(t||''))v=Number(t);else if(Object.hasOwn(env,t))v=env[t];else error(b,'번호 식은 반복 번호와 정수의 덧셈, 곱셈만 쓰세요: '+expr);return v;}
      function product(){let v=atom();while(tokens[k]==='*'){k++;v*=atom();}return v;}
      function sum(){let v=product();while(tokens[k]==='+'){k++;v+=product();}return v;}
      const v=sum();if(k!==tokens.length||!Number.isSafeInteger(v))error(b,'번호 식은 안전한 정수여야 합니다: '+expr);return v;
    }
    const key=(b,env)=>JSON.stringify([String(b.fields?.NAME||'').trim(),...['I','J'].slice(0,Number(b.fields?.DIM||0)).map(n=>integer(b.fields[n],env,b))]);
    function node(b,children={},fields=b.fields||{},extra=b.extraState||{}){
      if(++steps>100000)error(b,'펼친 블록이 너무 많습니다. 반복 범위를 줄여 주세요.');
      const n={children,type:b.type,id:b.id||'expanded'+serial++,count_:extra.count??2,gateCount_:extra.gateCount??1,isEnabled:()=>true,getFieldValue:k=>typeof fields[k]==='boolean'?(fields[k]?'TRUE':'FALSE'):(fields[k]??''),getInputTargetBlock:k=>children[k]||null};all.push(n);return n;
    }
    function expression(b,env={},args={},stack=[]){
      if(!b||b.disabled||b.enabled===false)error(b,'비어 있는 값 연결이 있습니다.');
      const f=b.fields||{},child=n=>{try{return expression(b.inputs?.[n]?.block||b.inputs?.[n]?.shadow,env,args,stack);}catch(e){e.blockId ||= b.id;throw e;}};
      if(b.type==='hw_get'){const k=key(b,env);if(!names.has(k))error(b,'먼저 이름을 정해 주세요: '+f.NAME);return names.get(k);}
      if(b.type==='hw_arg'){if(!Object.hasOwn(args,f.NAME))error(b,'없는 매개 이름입니다: '+f.NAME);return args[f.NAME];}
      if(b.type==='hw_cell'){const g=groups.get(f.NAME),r=integer(f.I,env,b),c=integer(f.J,env,b);if(!g||r<0||r>=g.length||c<0||c>=g[0].length)error(b,'입력 묶음 이름과 행, 열 범위를 확인하세요.');return g[r][c];}
      if(b.type==='hw_integer')return node({...b,type:'hw_number'},{},{VALUE:integer(f.EXPR,env,b)});
      if(b.type==='hw_call'){
        const def=functions.get(f.NAME);if(!def)error(b,'내 블록을 먼저 정의해 주세요: '+f.NAME);
        if(stack.includes(f.NAME))error(b,'내 블록은 자기 자신을 다시 부를 수 없습니다: '+f.NAME);
        const params=String(def.fields.PARAMS||'').split(',').map(s=>s.trim()).filter(Boolean);
        if(new Set(params).size!==params.length||params.length!==(b.extraState?.count??2))error(b,'매개 이름과 입력 개수를 확인하세요.');
        const passed=Object.fromEntries(params.map((p,i)=>[p,child('V'+i)]));
        const ints={...env};for(const [p,v]of Object.entries(passed)){delete ints[p];if(v.type==='hw_number'&&Number.isSafeInteger(Number(v.getFieldValue('VALUE'))))ints[p]=Number(v.getFieldValue('VALUE'));}
        return expression(def.inputs?.VALUE?.block,ints,passed,[...stack,f.NAME]);
      }
      if(b.type==='hw_many'||b.type==='hw_fold'){
        let values=[];let offset=0;
        if(b.type==='hw_fold'){const a=integer(f.A,env,b),z=integer(f.B,env,b);offset=a;if(z-a>10000)error(b,'번호 목록 범위를 줄여 주세요.');for(let i=a;i<=z;i++)values.push(expression(b.inputs?.VALUE?.block,{...env,[f.VAR]:i},args,stack));}
        else values=Array.from({length:b.extraState?.count??3},(_,i)=>child('V'+i));
        const constant=v=>node({...b,type:'hw_number'},{},{VALUE:v});
        const decision=(mode,a,bb,c)=>node({...b,type:'hw_decision'},{A:a,B:bb,C:c},{MODE:mode});
        if(f.MODE==='first'){let out=constant(-1);for(let i=values.length-1;i>=0;i--)out=decision('select',constant(i+offset),out,values[i]);return out;}
        if(!values.length)return constant(f.MODE==='and'?1:0);
        while(values.length>1){const next=[];for(let i=0;i<values.length;i+=2)next.push(i+1<values.length?decision(f.MODE,values[i],values[i+1]):values[i]);values=next;}return values[0];
      }
      return node(b,Object.fromEntries(Object.keys(b.inputs||{}).map(n=>[n,child(n)])));
    }
    function statements(b,env={}){for(;b;b=b.next?.block){if(b.disabled||b.enabled===false)continue;const f=b.fields||{};
      if(b.type==='hw_function'){if(!String(f.NAME||'').trim())error(b,'내 블록 이름을 넣어 주세요.');if(functions.has(f.NAME))error(b,'같은 내 블록 이름을 두 번 정했습니다.');functions.set(f.NAME,b);}
      else if(b.type==='hw_let'){const k=key(b,env);if(!String(f.NAME||'').trim())error(b,'이름을 넣어 주세요.');if(names.has(k))error(b,'같은 이름을 두 번 정했습니다: '+f.NAME);if(!b.inputs?.VALUE?.block)error(b,'이름에 붙일 값 연결이 비어 있습니다.');names.set(k,expression(b.inputs.VALUE.block,env));}
      else if(b.type==='hw_loop'){
        const a=Number(f.A),z=Number(f.B);if(!Number.isSafeInteger(a)||!Number.isSafeInteger(z)||Math.abs(z-a)>10000)error(b,'반복 양 끝은 정수 상수로 넣고 범위를 10000 이하로 줄여 주세요.');
        for(let i=a;a<=z?i<=z:i>=z;i+=a<=z?1:-1){if(++steps>100000)error(b,'반복이 너무 많습니다.');statements(b.inputs?.DO?.block,{...env,[f.VAR]:i});}
      }else if(b.type==='hw_group'){
        const rows=Number(f.ROWS),cols=Number(f.COLS);if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||cols<1||rows*cols>10000||groups.has(f.NAME))error(b,'입력 묶음 이름과 크기를 확인하세요.');
        groups.set(f.NAME,Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>node({...b,type:'hw_input'},{},{...f,NAME:f.NAME+'['+r+','+c+']',GRID:''}))));
      }else roots.push(expression(b,env));
    }}
    // 위에서 아래, 왼쪽에서 오른쪽 순서. 연결된 문장은 next 순서.
    for(const b of [...(state.blocks?.blocks||[])].sort((a,b)=>(a.y||0)-(b.y||0)||(a.x||0)-(b.x||0)))statements(b);
    const checkedFunctions=new Set(),checkingFunctions=new Set();
    function checkFunction(name){if(checkedFunctions.has(name))return;const def=functions.get(name);if(!def)return;
      if(checkingFunctions.has(name))error(def,'내 블록은 자기 자신을 다시 부를 수 없습니다: '+name);
      checkingFunctions.add(name);
      function calls(b){if(!b)return;if(b.type==='hw_call')checkFunction(b.fields.NAME);for(const i of Object.values(b.inputs||{}))calls(i.block);}
      calls(def.inputs?.VALUE?.block);checkingFunctions.delete(name);checkedFunctions.add(name);
    }
    for(const name of functions.keys())checkFunction(name);
    // 가상 id는 원래 경고 위치와 별개로 고유해야 한다.
    for(let i=0;i<all.length;i++){all[i].originId=all[i].id;all[i].id='expanded'+i;}
    const keep=new Set();function mark(b){if(!b||keep.has(b))return;keep.add(b);for(const c of Object.values(b.children))mark(c);}
    roots.forEach(mark);for(const b of names.values())mark(b);for(const g of groups.values())g.flat().forEach(mark);
    return {getAllBlocks:()=>all.filter(b=>keep.has(b))};
  }
  function toCircuit(workspace,inputs=[]){
    const flat=expand(B.serialization.workspaces.save(workspace));
    try{return compileFlat(flat,inputs);}catch(e){const b=flat.getAllBlocks().find(b=>b.id===e.blockId);if(b)e.blockId=b.originId;throw e;}
  }
  function compileState(state,inputs=[]){return compileFlat(expand(state),inputs);}
  const types = ['hw_fold','hw_let','hw_get','hw_loop','hw_integer','hw_group','hw_cell','hw_function','hw_arg','hw_call','hw_many','hw_direction','hw_input', 'hw_number', 'hw_arithmetic', 'hw_decision', 'hw_table', 'hw_memory', 'hw_output'];
  function compileFlat(workspace, inputs = []) {
    const parts = [], cells = [], outputs = [], onehot = [], cache = new Map(), sources = new Map();
    const blocks = workspace.getAllBlocks(false).filter(b => b.isEnabled());
    const add = p => { const id = 'p' + parts.length; parts.push({id, ...p}); return id; };
    const field = (b, n) => b.getFieldValue(n);
    const number = (b, n) => Number(field(b, n));
    const fail = (b, message) => {const e=new Error(message);e.blockId=b.id;throw e;};
    for (const b of blocks) if (b.type === 'hw_direction') {
      const name = field(b,'NAME').trim(), n = number(b,'N'), index = number(b,'INDEX');
      if (!name || index >= n) { const e = new Error('방향 이름과 칸 번호를 확인하세요. 칸 번호는 0부터 개수보다 작아야 합니다.'); e.blockId = b.id; throw e; }
      let group = onehot.find(g => g.name === name);
      if (group && group.members.length !== n) fail(b,'같은 방향 이름의 칸 개수가 다릅니다.');
      if (!group) {
        group = {name,members:[]}; onehot.push(group);
        for (let i=0;i<n;i++) { const id=add({op:'source'}); group.members.push(id); const c={id,name:name+'['+i+']',policy:1,min:0,max:1,grid:1,initial:i===0?1:0}; cells.push(c); sources.set(c.name,c); }
      }
      cache.set(b.id,group.members[index]);
    }
    for (const b of blocks) if (['hw_input', 'hw_memory'].includes(b.type)) {
      const name = field(b, 'NAME').trim(); if (!name) fail(b,'칸 이름을 넣어 주세요.');
      const cell = {name, policy: b.type === 'hw_input' ? 1 : 3, initial: number(b, 'INITIAL')};
      cell.min = number(b, 'MIN'); cell.max = number(b, 'MAX');
      if (field(b, 'INTEGER') === 'TRUE') cell.grid = 1;
      if (field(b, 'GRID').trim() !== '') cell.grid = number(b, 'GRID');
      if (!(cell.min <= cell.initial && cell.initial <= cell.max) || (cell.grid===1 && cell.initial%1!==0)) fail(b,'칸 처음값이 범위 또는 정수 선언과 맞지 않습니다.');
      if (sources.has(name)) {
        const c = sources.get(name);
        if (['policy', 'initial', 'min', 'max', 'grid'].some(k => c[k] !== cell[k])) fail(b,'같은 이름의 칸 선언이 다릅니다: ' + name);
        cache.set(b.id, c.id);
      } else {
        cell.id = add({op: 'source',blockId:b.originId||b.id}); sources.set(name, cell); cells.push(cell); cache.set(b.id, cell.id);
      }
    }
    const active = new Set();
    function read(b) {
      if (!b || !b.isEnabled()) throw new Error('비어 있는 값 연결이 있습니다.');
      if (cache.has(b.id)) return cache.get(b.id);
      if (active.has(b.id)) throw new Error('순환 연결입니다.'); active.add(b.id);
      const g = n => { try { return read(b.getInputTargetBlock(n)); } catch(e) { e.blockId ||= b.id; throw e; } };
      const mode = field(b, 'MODE'); let p;
      if (b.type === 'hw_number') p = {op: 'constant', value: number(b, 'VALUE')};
      else if (b.type === 'hw_arithmetic') {
        if (['abs','clamp','divide'].includes(mode)) {
          p={op:mode,value:g('A')};
          if (mode==='clamp') {p.low=number(b,'LOW');p.high=number(b,'HIGH');}
          if (mode==='divide') p.divisor=number(b,'DIVISOR');
        } else if (['min','max'].includes(mode)) p={op:mode,a:g('A'),b:g('B')};
        else if (mode === 'multiply') p = {op: 'multiply', a: g('A'), b: g('B')};
        else if (mode === 'affine' || mode === 'reglu') {
          p = {op: mode, terms: Array.from({length: b.count_}, (_, i) => [g('A' + i), number(b, 'W' + i)]), bias: number(b, 'BIAS')};
          if (mode === 'reglu') { p.gate = Array.from({length: b.gateCount_}, (_, i) => [g('G' + i), number(b, 'GW' + i)]); p.gateBias = number(b, 'GATE_BIAS'); }
        } else p = {op: 'affine', terms: mode === 'scale' ? [[g('A'), number(b, 'SCALE')]] : [[g('A'), 1], [g('B'), mode === 'subtract' ? -1 : 1]], bias: 0};
      } else if (b.type === 'hw_decision') {
        if (['and','or','not'].includes(mode)) { p={op:mode,a:g('A')}; if(mode!=='not') p.b=g('B'); }
        else if (mode === 'select') p = {op: 'select', condition: g('C'), yes: g('A'), no: g('B')};
        else if (mode === 'boolean') p = {op: 'boolean', value: g('A')};
        else { p = {op: 'compare', relation: mode, a: g('A'), b: g('B')}; if (field(b, 'EPSILON').trim() !== '') p.epsilon = number(b, 'EPSILON'); }
      } else if (b.type === 'hw_table') p = {op: 'index', index: g('INDEX'), candidates: Array.from({length: b.count_}, (_, i) => g('V' + i))};
      else throw new Error('값으로 쓸 수 없는 블록입니다.');
      const id = add({...p,blockId:b.originId||b.id}); cache.set(b.id, id); active.delete(b.id); return id;
    }
    for (const b of blocks) {
      if (b.type === 'hw_memory' && b.getInputTargetBlock('NEXT')) {
        const c = sources.get(field(b, 'NAME').trim());
        if (c.next) fail(b,'다음값은 이름마다 한 곳에서 연결하세요: ' + c.name);
        c.next = read(b.getInputTargetBlock('NEXT'));
      }
      if (b.type === 'hw_output') { try { outputs.push({name:field(b,'NAME').trim(),value:read(b.getInputTargetBlock('VALUE'))}); } catch(e) {e.blockId ||= b.id;throw e;} }
    }
    for (const c of cells) if (c.policy === 3 && !c.next) fail(blocks.find(b=>b.type==='hw_memory' && field(b,'NAME').trim()===c.name),'기억 칸 다음값을 연결하세요: ' + c.name);
    const outputNames=new Set();
    for(const b of blocks.filter(b=>b.type==='hw_output')) {
      const name=field(b,'NAME').trim();
      if(!name || outputNames.has(name)) fail(b,'출력 이름을 채우고 서로 다른 이름을 쓰세요.');
      outputNames.add(name);
    }
    // 미연결 수식도 망에 포함하되, 빈 연결은 오류로 알린다.
    for (const b of blocks) if (b.type !== 'hw_output') read(b);
    return {version: 1, parts, cells, outputs, inputs, ...(onehot.length ? {onehot} : {})};
  }
  function fromCircuit(workspace, circuit) {
    const parts = new Map(circuit.parts.map(p => [p.id, p]));
    const cells = new Map(circuit.cells.map(c => [c.id, c]));
    const refs=p=>[...['a','b','condition','yes','no','index'].filter(k=>p[k]).map(k=>p[k]),
      ...(['boolean','abs','clamp','divide'].includes(p.op)?[p.value]:[]),
      ...(p.terms||[]).map(t=>t[0]),...(p.gate||[]).map(t=>t[0]),...(p.candidates||[])];
    const uses=new Map();const use=id=>uses.set(id,(uses.get(id)||0)+1);
    for(const p of circuit.parts)for(const id of refs(p))use(id);
    for(const o of circuit.outputs)use(o.value);
    for(const c of circuit.cells)if(c.next)use(c.next);
    const shared=new Set([...uses].filter(([id,n])=>n>=2).map(([id])=>id));
    const sharedNames=new Map([...shared].map((id,i)=>[id,'공유'+i]));
    let count = 0;
    function make(id, stack = new Set(), defining=false) {
      if(shared.has(id)&&!defining)return {type:'hw_get',fields:{NAME:sharedNames.get(id),DIM:'0',I:'0',J:'0'}};
      if (stack.has(id) || ++count > 10000) throw new Error('편집기에 펼치기에는 회로가 너무 크거나 순환합니다.');
      const path = new Set(stack); path.add(id);
      const p = parts.get(id); if (!p) throw new Error('없는 부품: ' + id);
      const fields = {}, inputs = {}; let type, extraState;
      const child = (name, ref) => { inputs[name] = {block: make(ref, path)}; };
      if (p.op === 'source') {
        const group=(circuit.onehot || []).find(g=>g.members.includes(id));
        if(group) return {type:'hw_direction',fields:{NAME:group.name,N:group.members.length,INDEX:group.members.indexOf(id)}};
        const c = cells.get(id); type = c.policy === 1 ? 'hw_input' : 'hw_memory'; fields.NAME = c.name;
        fields.MIN = c.min ?? -3.4028234663852886e38; fields.MAX = c.max ?? 3.4028234663852886e38;
        fields.INITIAL = c.initial ?? 0; fields.INTEGER = c.grid === 1 ? 'TRUE' : 'FALSE'; fields.GRID = c.grid !== undefined && c.grid !== 1 ? String(c.grid) : '';
      } else if (p.op === 'constant') { type = 'hw_number'; fields.VALUE = p.value; }
      else if (['affine', 'reglu'].includes(p.op)) {
        type = 'hw_arithmetic'; extraState = {mode: p.op, count: p.terms.length, gateCount: (p.gate || []).length}; fields.MODE = p.op; fields.BIAS = p.bias ?? 0;
        p.terms.forEach(([id, k], i) => { child('A' + i, id); fields['W' + i] = k; });
        if (p.op === 'reglu') { fields.GATE_BIAS = p.gateBias ?? 0; p.gate.forEach(([id, k], i) => { child('G' + i, id); fields['GW' + i] = k; }); }
      } else if (['min','max','abs','clamp','divide'].includes(p.op)) {
        type='hw_arithmetic'; extraState={mode:p.op}; fields.MODE=p.op;
        child('A',p.value ?? p.a); if(p.b) child('B',p.b);
        if(p.op==='clamp') {fields.LOW=p.low;fields.HIGH=p.high;}
        if(p.op==='divide') fields.DIVISOR=p.divisor;
      } else if (['and','or','not'].includes(p.op)) {
        type='hw_decision'; extraState={mode:p.op}; fields.MODE=p.op; child('A',p.a); if(p.b) child('B',p.b);
      } else if (p.op === 'multiply') {
        type = 'hw_arithmetic'; extraState = {mode: 'multiply'}; fields.MODE = 'multiply'; child('A', p.a); child('B', p.b);
      } else if (['select', 'compare', 'boolean'].includes(p.op)) {
        type = 'hw_decision'; const mode = p.op === 'compare' ? p.relation : p.op; extraState = {mode}; fields.MODE = mode;
        if (p.op === 'select') { child('C', p.condition); child('A', p.yes); child('B', p.no); }
        else if (p.op === 'compare') { fields.EPSILON = p.epsilon === undefined ? '' : String(p.epsilon); child('A', p.a); child('B', p.b); } else child('A', p.value);
      } else if (p.op === 'index') {
        type = 'hw_table'; extraState = {count: p.candidates.length}; child('INDEX', p.index); p.candidates.forEach((id, i) => child('V' + i, id));
      } else throw new Error('모르는 부품: ' + p.op);
      return {type, fields, inputs, ...(extraState ? {extraState} : {})};
    }
    const top = []; let y = 20;
    const place = b => { b.x = 24; b.y = y; y += 260; top.push(b); };
    const visited=new Set(),visiting=new Set();
    function define(id){if(visited.has(id))return;if(visiting.has(id))throw new Error('순환 연결입니다.');visiting.add(id);
      const p=parts.get(id);if(!p)throw new Error('없는 부품: '+id);
      for(const ref of refs(p))define(ref);
      if(shared.has(id))place({type:'hw_let',fields:{NAME:sharedNames.get(id),DIM:'0',I:'0',J:'0'},inputs:{VALUE:{block:make(id,new Set(),true)}}});
      visiting.delete(id);visited.add(id);
    }
    for(const p of circuit.parts)define(p.id);
    for (const c of circuit.cells) if (c.policy === 3) {
      const block = make(c.id,new Set(),true); block.inputs.NEXT = {block: make(c.next)}; place(block);
    }
    for (const o of circuit.outputs) place({type: 'hw_output', fields: {NAME: o.name}, inputs: {VALUE: {block: make(o.value)}}});
    // 출력에 닿지 않는 부품도 불러온다.
    const referenced = new Set();
    function mark(id) {
      if (referenced.has(id)) return; referenced.add(id);
      const p = parts.get(id);
      for (const key of ['a', 'b', 'condition', 'yes', 'no', 'index']) if (p[key]) mark(p[key]);
      if (['boolean','abs','clamp','divide'].includes(p.op)) mark(p.value);
      for (const key of ['terms', 'gate']) for (const [ref] of p[key] || []) mark(ref);
      for (const ref of p.candidates || []) mark(ref);
    }
    for (const c of circuit.cells) { if (c.policy === 3) { mark(c.id); mark(c.next); } }
    for (const o of circuit.outputs) mark(o.value);
    for (const p of circuit.parts) if (!referenced.has(p.id)) { place(make(p.id)); mark(p.id); }
    let blockCount=0;function countBlocks(b){if(++blockCount>10000)throw new Error('편집기에 펼치기에는 회로가 너무 큽니다. 반복으로 줄여 주세요.');for(const i of Object.values(b.inputs||{}))countBlocks(i.block);}
    top.forEach(countBlocks);
    B.serialization.workspaces.load({blocks: {languageVersion: 0, blocks: top}}, workspace);
  }
  root.HWBlocks = {types, toCircuit, fromCircuit, compileState, expand};
})(globalThis);
