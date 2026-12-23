/* 한국어 블록과 회로 JSON 변환. */
(function (root) {
  'use strict';
  const B = root.Blockly;
  // 값 칸. hint는 모바일·설명용 이름(input.hwLabel_)이고 shown은 블록 위에 보이는 짧은 글자다.
  // shown이 문자열이면 빈 글자라도 라벨 필드를 둬서 나중에 바꿀 수 있게 한다.
  function slot(block, name, hint, shown) {
    const input = block.appendValueInput(name).setCheck('Number');
    if (typeof shown === 'string') input.appendField(new B.FieldLabel(shown));
    input.hwLabel_ = hint; return input;
  }
  function value(block, name, label) { return slot(block, name, label, label); }
  // 인라인 블록 안에서 줄을 바꾼다(Blockly 10.2+ EndRowInput). 없으면 같은 줄에 둔다.
  function row(block, name = '') { return block.appendEndRowInput ? block.appendEndRowInput(name) : block.appendDummyInput(name); }
  // 보조 설명 라벨. 글자 크기는 그대로 두고 흐리게만 그린다(측정이 어긋나지 않게).
  function soft(label) { return new B.FieldLabel(label, 'hwDim'); }
  // 메뉴에는 원래 이름을, 블록 위에는 짧은 기호를 보인다. getText()와 저장값은 그대로다.
  function pick(options, shown, validator) {
    const field = new B.FieldDropdown(options, validator), display = field.getDisplayText_.bind(field);
    field.getDisplayText_ = () => shown[field.getValue()] ?? display();
    return field;
  }
  // 1 육각형(0/1 판단), 2 둥근 값.
  function outline(block, hex) { block.setOutputShape(hex ? 1 : 2); }
  function num(x = 0) { return new B.FieldNumber(x); }
  // Keep the f32 sentinel exact in the editor and in saved JSON.
  function bound(value) {
    const field=num(value), display=field.getDisplayText_.bind(field);
    field.getDisplayText_=()=>field.getValue()===value ? (value<0?'−':'')+'3.4e38' : display();
    return field;
  }
  function text(x) { return new B.FieldTextInput(x); }
  function finish(block, color, tip) { block.setOutput(true, 'Number'); block.setColour(color); block.setTooltip('망에서: ' + tip); }
  B.Blocks.hw_input = {init() {
    // 핵심 줄: 이름과 범위. 둘째 줄: 흐린 상세 설정(처음값·정수·격자 걸음).
    this.appendDummyInput().appendField('입력').appendField(text('입력'), 'NAME').appendField(num(0), 'MIN').appendField(soft('~')).appendField(num(1), 'MAX');
    this.appendDummyInput().appendField(soft('처음')).appendField(num(0), 'INITIAL').appendField(soft('정수')).appendField(new B.FieldCheckbox('FALSE'), 'INTEGER').appendField(soft('격자')).appendField(text(''), 'GRID');
    this.getField('GRID').setTooltip('격자 걸음 (선택)');
    finish(this, 205, '입력 원천 칸이 됩니다. 같은 이름은 같은 값을 읽습니다. 첫 줄은 이름과 최소 ~ 최대입니다.');
  }};
  B.Blocks.hw_number = {init() {
    this.appendDummyInput().appendField(num(0), 'VALUE'); outline(this, false); finish(this, 240, 'f32 상수입니다.');
  }};
  B.Blocks.hw_arithmetic = {
    init() {
      this.count_ = 2; this.gateCount_ = 1; this.setInputsInline(true);
      this.appendDummyInput('HEADER').appendField(pick([
        ['더하기', 'add'], ['빼기', 'subtract'], ['수 곱하기', 'scale'], ['곱하기 두 값', 'multiply'],
        ['가중합', 'affine'], ['곱렐루', 'reglu'], ['최소', 'min'], ['최대', 'max'], ['절댓값', 'abs'], ['자르기', 'clamp'], ['나누기 상수', 'divide']
      ], {add:'+', subtract:'−', scale:'× 수', multiply:'×', affine:'Σ 가중합', reglu:'곱렐루', min:'최소', max:'최대', abs:'절댓값', clamp:'자르기', divide:'÷'},
      mode => { this.shape(mode); return mode; }), 'MODE');
      this.shape('add'); outline(this, false); finish(this, 260, '가중합 행이 됩니다.');
      this.setTooltip(() => '망에서: ' + ({add:'가중합 한 행입니다.',subtract:'음수 계수를 가진 가중합 한 행입니다.',scale:'상수 계수의 가중합 한 행입니다.',multiply:'곱렐루 두 개와 가중합입니다.',affine:'항 순서를 보존하는 가중합 한 행입니다.',reglu:'가중합에 문 값의 양수 부분을 곱합니다.',min:'비교 망과 표읽기로 작은 값을 복사합니다.',max:'비교 망과 표읽기로 큰 값을 복사합니다.',abs:'양수와 음수 렐루를 더합니다.',clamp:'최대와 최소 망으로 아래와 위 사이를 고릅니다.',divide:'2의 거듭제곱 역수를 가진 가중합입니다.'}[this.getFieldValue('MODE')]));
    },
    shape(mode) {
      // 드롭다운을 제외한 입력을 바꾼다. 사용자가 모드를 바꿀 때 연결은 분리된다.
      for (const input of [...this.inputList]) if (input.name !== 'HEADER') this.removeInput(input.name);
      // 가중합·곱렐루: 첫 줄 "Σ 가중합▾ 편향 [0]", 항마다 "+ [w] × ( )" 한 줄.
      // 나머지: "( ) 연산▾ ( )" 한 줄 타원. 값 칸 이름 순서(A, B / A0.., G0..)는 그대로다.
      const term = (input, weight, i, hint) => {
        const line = slot(this, input + i, hint + ' ' + (i + 1)).appendField(soft('+')).appendField(num(1), weight + i).appendField('×');
        row(this, 'ROW_' + input + i); return line;
      };
      if (mode === 'affine' || mode === 'reglu') {
        row(this, 'BIAS_LINE').appendField(soft('편향')).appendField(num(0), 'BIAS');
        for (let i = 0; i < this.count_; i++) term('A', 'W', i, '항');
        if (mode === 'reglu') {
          row(this, 'GATE_LINE').appendField('× 문 양수부').appendField(soft('편향')).appendField(num(0), 'GATE_BIAS');
          for (let i = 0; i < this.gateCount_; i++) term('G', 'GW', i, '문항');
        }
      } else {
        slot(this, 'A', '값 A');
        if (mode === 'abs') return; // "절댓값▾ ( )"
        this.moveInputBefore('HEADER', null);
        if (mode === 'clamp') { this.appendDummyInput('BOUNDS').appendField(num(0),'LOW').appendField(soft('~')).appendField(num(1),'HIGH'); return; }
        if (mode === 'divide') { this.appendDummyInput('DIVISOR_LINE').appendField(num(2),'DIVISOR'); return; }
        if (mode === 'scale') this.appendDummyInput('SCALE_LINE').appendField(num(1), 'SCALE');
        else slot(this, 'B', '값 B');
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
      this.setInputsInline(true);
      this.appendDummyInput('HEADER').appendField(pick([
        ['크다 >', '>'], ['크거나 같다 >=', '>='], ['같다 ==', '=='], ['그리고 0/1', 'and'], ['또는 0/1', 'or'], ['아니다 0/1', 'not'], ['만약이면 고르기', 'select'], ['비트반올림', 'boolean'], ['사이 아래<=값<=위 0/1', 'between'], ['사이미만 아래<=값<위 0/1', 'between_lt']
      ], {'>':'>', '>=':'≥', '==':'=', and:'그리고', or:'또는', not:'아니다', select:'만약', boolean:'반올림 0/1', between:'사이 ≤', between_lt:'사이 <'},
      mode => { this.shape(mode); return mode; }), 'MODE');
      this.shape('>'); finish(this, 290, '비교 결과는 0 또는 1입니다.');
      this.setTooltip(() => '망에서: ' + ({between_lt:'크거나같다와 크다 하나씩과 그리고 하나입니다. 아래 <= 값 이고 값 < 위 이면 1.',between:'크거나같다 두 개와 그리고 하나입니다. 아래 <= 값 이고 값 <= 위 이면 1.',and:'0/1 곱렐루입니다. 결과도 0/1입니다.',or:'두 비트의 합에서 곱을 뺍니다. 결과도 0/1입니다.',not:'1에서 비트를 뺍니다. 결과도 0/1입니다.',select:'곱렐루 두 개와 가중합으로 분기를 고릅니다.',boolean:'f32 비트반올림 행입니다.'}[this.getFieldValue('MODE')] || '차이와 렐루로 비교합니다. 허용 폭 e를 비워 두면 정확합니다. 넣으면 아주 가까운 두 값은 정확한 답과 다를 수 있습니다. 결과는 0/1입니다.'));
    },
    shape(mode) {
      // 판단은 한 줄 육각형 "< ( ) >▾ ( ) ± [ ] >", 고르기만 값을 돌려주는 둥근 모양이다.
      for (const input of [...this.inputList]) if (input.name !== 'HEADER') this.removeInput(input.name);
      outline(this, mode !== 'select');
      if (mode === 'select') { slot(this, 'C', '조건 0/1'); slot(this, 'A', '참이면', '이면'); slot(this, 'B', '아니면', '아니면'); return; }
      if (mode === 'not' || mode === 'boolean') { slot(this, 'A', mode === 'boolean' ? '반올림할 값 0..1' : '값 A'); return; }
      if (mode === 'between' || mode === 'between_lt') {
        slot(this, 'A', '값 x'); this.moveInputBefore('HEADER', null);
        slot(this, 'B', '아래 (x 가 이 값 이상)');
        slot(this, 'C', mode === 'between' ? '위 (x 가 이 값 이하)' : '위 (x 가 이 값 미만)', '~'); return;
      }
      slot(this, 'A', '값 A'); this.moveInputBefore('HEADER', null); slot(this, 'B', '값 B');
      if (['>', '>=', '=='].includes(mode)) {
        const epsilon = text('');
        epsilon.setTooltip('허용 폭 e (선택). 비우면 정확히 비교합니다.');
        this.appendDummyInput('EPSILON_LINE').appendField(soft('±')).appendField(epsilon, 'EPSILON');
      }
    },
    saveExtraState() { return {mode: this.getFieldValue('MODE')}; },
    loadExtraState(s) { this.setFieldValue(s.mode, 'MODE'); this.shape(s.mode); }
  };
  B.Blocks.hw_table = {
    init() {
      // "목록에서 ( ) 번째" 다음 줄에 "0( ) 1( ) 2( )" 후보, 넷마다 줄을 바꾼다.
      this.count_ = 3; this.setInputsInline(true); slot(this, 'INDEX', '목록에서 0부터 n번째', '목록에서'); this.shape();
      outline(this, false); finish(this, 170, 'floor(번호)로 읽습니다. 범위 밖이면 가까운 끝값입니다. 후보 수는 오른쪽 버튼 메뉴에서 바꿉니다.');
    },
    shape() {
      for (const i of [...this.inputList]) if (i.name !== 'INDEX') this.removeInput(i.name);
      row(this, 'PICK').appendField('번째');
      for (let i = 0; i < this.count_; i++) {
        slot(this, 'V' + i, '후보 ' + i, String(i));
        if ((i + 1) % 4 === 0 && i + 1 < this.count_) row(this, 'ROW_V' + i);
      }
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
    // 1줄 이름·처음값, 2줄 흐린 상세(범위·정수·격자), 3줄 "다음 ( ) 조건 ( )" 값 칸.
    this.setInputsInline(true);
    row(this).appendField('기억').appendField(text('기억'), 'NAME').appendField(soft('처음')).appendField(num(0), 'INITIAL');
    row(this).appendField(soft('범위')).appendField(bound(-3.4028234663852886e38), 'MIN').appendField(soft('~')).appendField(bound(3.4028234663852886e38), 'MAX')
      .appendField(soft('정수')).appendField(new B.FieldCheckbox('FALSE'), 'INTEGER').appendField(soft('격자')).appendField(text(''), 'GRID');
    this.getField('GRID').setTooltip('격자 걸음 (선택)');
    slot(this, 'NEXT', '다음 값', '다음'); slot(this, 'WHEN', '조건 (선택)', '조건');
    outline(this, false); finish(this, 35, '읽기만 할 때는 다음 값을 비웁니다. 같은 이름의 조건이 여럿이면 먼저 맞는 줄을 쓰고, 모두 맞지 않으면 값을 유지합니다.');
  }};
  B.Blocks.hw_output = {init() {
    // 연결이 없는 종단 블록: "출력 [결과] = ( )" 한 줄.
    this.setInputsInline(true);
    this.appendDummyInput().appendField('출력').appendField(text('결과'), 'NAME'); slot(this, 'VALUE', '값', '=');
    this.setColour(120); this.setTooltip('망에서: 밖으로 내보내는 출력 wire가 됩니다.');
  }};

  B.Blocks.hw_direction = {init() {
    this.appendDummyInput().appendField('방향').appendField(text('방향'),'NAME')
      .appendField(soft('칸')).appendField(new B.FieldNumber(4,1,100,1),'N').appendField(soft('중')).appendField(new B.FieldNumber(0,0,99,1),'INDEX').appendField(soft('번'));
    outline(this,false);finish(this,205,'원핫으로 선언한 입력 원천 묶음입니다. 칸 개수 중 정확히 하나만 1이며 0부터 센 고른 칸을 읽습니다.');
  }};
  function statement(b, tip) {
    b.setPreviousStatement(true); b.setNextStatement(true); b.setColour(65); b.setTooltip('망에서: ' + tip);
  }
  // 한 줄 "이름 [값] 번호[없음▾] [i] [j]". 번호 칸은 번호 개수만큼만 보인다(숨겨도 값과 저장은 유지).
  function address(b, lead) {
    const show = dim => { b.getField('I')?.setVisible(dim !== '0'); b.getField('J')?.setVisible(dim === '2'); };
    b.appendDummyInput().appendField(lead).appendField(text('값'),'NAME')
      .appendField(soft('번호')).appendField(new B.FieldDropdown([['없음','0'],['하나','1'],['둘','2']], dim => { show(dim); return dim; }),'DIM')
      .appendField(text('0'),'I').appendField(text('0'),'J');
    show('0');
  }
  B.Blocks.hw_let={init(){this.setInputsInline(true);address(this,'이름');slot(this,'VALUE','값','=');statement(this,'식을 한 번 만들고 이름으로 같은 부품을 나눠 씁니다.');}};
  B.Blocks.hw_get={init(){address(this,'꺼내기');outline(this,false);finish(this,65,'이름에 붙인 같은 부품 wire를 읽습니다. 복사하지 않습니다.');}};
  B.Blocks.hw_loop={init(){
    // 홈·돌기와 C자 입. 머리 "반복 [i] [0] ~ [3]".
    this.appendDummyInput().appendField('반복').appendField(text('i'),'VAR').appendField(soft('=')).appendField(num(0),'A').appendField(soft('~')).appendField(num(3),'B');
    this.appendStatementInput('DO').hwLabel_='할 일';statement(this,'양 끝을 포함해 정수마다 안의 블록을 컴파일 때 펼칩니다.');
  }};
  B.Blocks.hw_integer={init(){this.appendDummyInput().appendField('컴파일 정수 식').appendField(text('i'),'EXPR');finish(this,65,'반복 번호와 상수의 덧셈, 곱셈을 컴파일 때 계산한 상수입니다.');}};
  B.Blocks.hw_group={init(){
    this.appendDummyInput().appendField('입력 칸 묶음').appendField(text('판'),'NAME').appendField('행').appendField(num(6),'ROWS').appendField('열').appendField(num(7),'COLS');
    this.appendDummyInput().appendField(soft('범위')).appendField(num(-1),'MIN').appendField(soft('~')).appendField(num(1),'MAX').appendField(soft('처음')).appendField(num(0),'INITIAL').appendField(soft('정수')).appendField(new B.FieldCheckbox('TRUE'),'INTEGER');
    statement(this,'행과 열 순서로 입력 원천 칸을 만듭니다. 번호는 0부터입니다.');
  }};
  // 글 회로에서 불러온 칸별 대신 목록을 블록판을 다시 저장할 때도 남긴다.
  B.Blocks.hw_group.saveExtraState=function(){return this.sentinel_ ? {sentinel:this.sentinel_} : null;};
  B.Blocks.hw_group.loadExtraState=function(s){this.sentinel_=s?.sentinel;};
  B.Blocks.hw_cell={init(){this.appendDummyInput().appendField('입력 묶음').appendField(text('판'),'NAME').appendField('행').appendField(text('r'),'I').appendField('열').appendField(text('c'),'J');finish(this,205,'컴파일 때 정한 좌표의 입력 원천 wire를 읽습니다.');}};
  B.Blocks.hw_function={init(){this.setInputsInline(true);this.appendDummyInput().appendField('내 블록').appendField(text('계산'),'NAME').appendField(soft('매개')).appendField(text('a,b'),'PARAMS');this.getField('PARAMS').setTooltip('매개 이름을 쉼표로 나눠 적습니다.');slot(this,'VALUE','결과','=');this.setColour(330);this.setTooltip('망에서: 부르는 곳마다 결과 식을 펼칩니다. 재귀는 오류입니다.');}};
  B.Blocks.hw_function.customContextMenu=function(options){options.push({text:'입력과 출력 포트 규격 정하기',enabled:true,callback:()=>{const current=this.libraryMeta_?.ports||{inputs:String(this.getFieldValue('PARAMS')||'').split(',').filter(Boolean).map(()=>({kind:'int',min:0,max:1})),output:{kind:'bool'}};const raw=prompt('포트 규격 JSON',JSON.stringify(current));if(raw===null)return;try{const ports=JSON.parse(raw);this.libraryMeta_={...this.libraryMeta_,ports};this.workspace.fireChangeListener(new B.Events.BlockChange(this,'mutation',null,null,raw));}catch(e){alert('포트 규격 JSON을 확인하세요.');}}});};
  B.Blocks.hw_function.saveExtraState=function(){return this.libraryMeta_||{};};
  B.Blocks.hw_function.loadExtraState=function(s){this.libraryMeta_=s;if(s&&s.libraryRef){this.setColour(210);this.setTooltip('라이브러리 참조(압축 조립): '+s.libraryRef.id+' 해시 '+String(s.libraryRef.hash).slice(0,12)+' / 몸체는 컴파일할 때 풀어 해시를 검사합니다');}};
  B.Blocks.hw_arg={init(){this.appendDummyInput().appendField('매개').appendField(text('a'),'NAME');finish(this,330,'부르는 곳에서 연결한 식의 wire입니다.');}};
  B.Blocks.hw_call={init(){this.setInputsInline(true);this.appendDummyInput().appendField('부르기').appendField(text('계산'),'NAME');this.count_=2;this.shape();outline(this,false);finish(this,330,'내 블록 결과 식을 컴파일 때 펼칩니다.');this.setTooltip(()=>{const item=root.HWLibraryCatalog?.[this.getFieldValue('NAME')];return item?item.description+' / 층 '+item.network.layers+' / 가중치 '+item.network.weights:'망에서: 내 블록 결과 식을 컴파일 때 펼칩니다.';});},
    // 값 칸을 한 줄에 넷씩 둔다. 칸 사이 글자는 블록별 slotText_로 정한다(없으면 칸만).
    shape(){for(const i of [...this.inputList])if(/^(V|ROW_V)/.test(i.name))this.removeInput(i.name);
      for(let i=0;i<this.count_;i++){slot(this,'V'+i,'매개 '+(i+1),this.slotText_?.(i));if((i+1)%4===0&&i+1<this.count_)row(this,'ROW_V'+i);}},
    saveExtraState(){return {count:this.count_};},loadExtraState(s){this.count_=Math.max(0,Math.min(100,s.count));this.shape();},
    customContextMenu(options){resizeMenu(this,options);}};
  B.Blocks.hw_many={init(){this.setInputsInline(true);this.appendDummyInput().appendField(pick([['여러 입력 그리고','and'],['여러 입력 또는','or'],['처음 참인 번호','first'],['우선순위: 조건0 값0 조건1 값1 ... 기본','priority']],{and:'모두',or:'하나라도',first:'처음 참 번호',priority:'우선순위'},mode=>{this.relabel_(mode);return mode;}),'MODE');this.count_=3;this.shape();outline(this,true);finish(this,290,'그리고와 또는은 균형 이진 망, 처음 참인 번호는 고르기 망입니다. 없으면 -1입니다. 우선순위는 입력을 (조건, 값) 짝으로 읽고 마지막 하나가 기본값입니다(입력 수는 홀수, 고르기를 겹쳐 쓴 것과 같은 망).');},
    // 그리고·또는은 0/1 육각형, 번호·우선순위는 값을 돌려주는 둥근 모양. 칸 사이 글자도 연산에 맞춘다.
    slotText_(i,mode=this.getFieldValue('MODE')){
      if(mode==='and'||mode==='or')return i?(mode==='and'?'그리고':'또는'):'';
      if(mode==='priority')return i%2?'이면':i===0?'':i===this.count_-1?'아니면':'아니고';
      return i?',':'';
    },
    relabel_(mode){
      outline(this,mode==='and'||mode==='or');
      for(const input of this.inputList){const m=/^V(\d+)$/.exec(input.name);if(m&&input.fieldRow[0])input.fieldRow[0].setValue(this.slotText_(+m[1],mode));}
    },
    shape:B.Blocks.hw_call.shape,saveExtraState:B.Blocks.hw_call.saveExtraState,loadExtraState:B.Blocks.hw_call.loadExtraState,customContextMenu:B.Blocks.hw_call.customContextMenu};
  // 한 줄 "번호 [i] [0] ~ [6] 모두 참▾ < 각 조건 >". 0/1을 내면 육각형, 번호를 내면 둥근 모양.
  B.Blocks.hw_fold={init(){this.setInputsInline(true);this.appendDummyInput().appendField('번호').appendField(text('i'),'VAR').appendField(soft('=')).appendField(text('0'),'A').appendField(soft('~')).appendField(text('6'),'B');this.appendDummyInput().appendField(new B.FieldDropdown([['모두 참','and'],['하나라도 참','or'],['처음 참인 번호','first']],mode=>{outline(this,mode!=='first');return mode;}),'MODE');slot(this,'VALUE','각 조건','각');outline(this,true);finish(this,290,'번호마다 조건을 펼쳐 균형 논리 망 또는 고르기 망으로 만듭니다. 빈 범위의 처음 참은 -1입니다.');}};
  function resizeMenu(b,options){for(const d of [1,-1])options.push({text:d>0?'입력 추가':'입력 지우기',enabled:d>0?b.count_<100:b.count_>0,callback(){const children=b.inputList.filter(i=>i.connection).map(i=>[i.name,i.connection.targetBlock()]);b.count_+=d;b.shape();for(const [n,c]of children)if(c&&b.getInput(n))b.getInput(n).connection.connect(c.outputConnection);}});}

  B.Blocks.hw_port={init(){this.setInputsInline(true);this.appendDummyInput().appendField('포트').appendField(text('{"kind":"bool"}'),'SPEC').appendField(soft('직접 변환')).appendField(new B.FieldCheckbox('FALSE'),'MANUAL');slot(this,'VALUE','값','=');outline(this,false);finish(this,190,'규격이 다르면 증명 가능한 정확 변환만 자동으로 넣습니다.');}};
  B.Blocks.hw_vector={init(){this.setInputsInline(true);this.appendDummyInput().appendField('값 묶음');this.count_=4;this.shape();outline(this,false);finish(this,190,'여러 선을 하나의 포트 묶음으로 전달합니다.');},slotText_:i=>String(i),shape:B.Blocks.hw_call.shape,saveExtraState:B.Blocks.hw_call.saveExtraState,loadExtraState:B.Blocks.hw_call.loadExtraState,customContextMenu:B.Blocks.hw_call.customContextMenu};
  B.Blocks.hw_lane={init(){this.setInputsInline(true);this.appendDummyInput().appendField('묶음의 칸').appendField(num(0),'INDEX');slot(this,'VALUE','묶음','←');outline(this,false);finish(this,190,'포트 묶음에서 0부터 시작하는 칸을 읽습니다.');}};
  // Script blocks are a visual front end to the same numeric circuit IR.
  // The palette gives numeric sockets editable, replaceable shadow values.
  const operators = {
    plus:['+', 'add'], minus:['−','subtract'], times:['×','multiply'],
    gt:['>', '>'], lt:['<','<'], eq:['=', '=='], both:['그리고','and'],
    either:['또는','or'], invert:['아니다','not']
  };
  const commands=['start','set','change','emit','repeat','if','ifelse'];
  const scriptTypes=[...commands,'var','sensor','divide',...Object.keys(operators)];
  function operand(b,name,label,condition=false) {
    const input=slot(b,name,label);
    if(condition) input.setCheck('Boolean');
    return input;
  }
  function resultShape(b,condition=false) {
    b.setInputsInline(true);
    b.setOutput(true,condition?['Boolean','Number']:'Number');
    outline(b,condition);
  }
  for(const [key,[symbol,op]] of Object.entries(operators)){
    B.Blocks['hw_'+key]={init(){
      const logical=['and','or','not'].includes(op);
      if(op!=='not')operand(this,'A','왼쪽 값',logical);
      operand(this,op==='not'?'A':'B',op==='not'?'조건':'오른쪽 값',logical).appendField(symbol);
      resultShape(this,logical||['>','<','=='].includes(op));
      this.setTooltip(logical?'연산에서 초록색 비교 블록(0 > 50)을 골라 조건 칸에 넣으세요.':'숫자를 누르거나 다른 식을 끼우세요.');
    }};
  }
  B.Blocks.hw_divide={init(){
    operand(this,'A','나눌 값');
    this.appendDummyInput().appendField('÷').appendField(num(2),'DIVISOR');
    resultShape(this);
    this.setTooltip('오른쪽에는 0이 아닌 상수를 넣으세요.');
  }};
  B.Blocks.hw_start={init(){
    const flag='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 22V3" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M5 3C11-1 14 8 21 3V15C14 20 11 11 5 15Z" fill="#3ccd65" stroke="#218d48" stroke-width="1.3"/></svg>';
    this.appendDummyInput().appendField(new B.FieldImage('data:image/svg+xml,'+encodeURIComponent(flag),24,24,'실행',()=>{
      if(!this.isInFlyout && this.workspace.rendered)
        this.getSvgRoot().dispatchEvent(new CustomEvent('hwblocks:run',{bubbles:true}));
    })).appendField('클릭했을 때');
    this.setNextStatement(true,'Script');
    this.hat='cap';
    this.setTooltip('실행할 때마다 아래에 연결한 명령을 위에서부터 한 번 처리합니다.');
  }};
  function command(b){
    b.setPreviousStatement(true,'Script');b.setNextStatement(true,'Script');b.setInputsInline(true);
  }
  B.Blocks.hw_emit={init(){
    operand(this,'VALUE','출력할 값').appendField('출력').appendField(text('결과'),'NAME').appendField('에');
    this.appendDummyInput().appendField('보내기');
    command(this);this.setTooltip('이 줄에서 계산한 값을 출력합니다. 같은 출력은 마지막 값을 사용합니다.');
  }};
  for(const [key,label] of [['set','으로 정하기'],['change','만큼 바꾸기']]){
    B.Blocks['hw_'+key]={init(){
      operand(this,'VALUE','값').appendField(text('점수'),'NAME').appendField('를');
      this.appendDummyInput().appendField(label);command(this);
      this.setTooltip('같은 이름의 변수를 사용합니다. 한 틱을 시작할 때의 기본값은 0입니다.');
    }};
  }
  B.Blocks.hw_var={init(){
    this.appendDummyInput().appendField(text('점수'),'NAME');resultShape(this);
    this.setTooltip('위에서 정한 변수의 값을 읽습니다.');
  }};
  B.Blocks.hw_sensor={init(){
    this.appendDummyInput().appendField('입력').appendField(text('신호'),'NAME');resultShape(this);
    this.setTooltip('0~100 사이의 정수입니다. 실행 화면에서 값을 바꿀 수 있습니다.');
  }};
  B.Blocks.hw_repeat={init(){
    this.appendDummyInput().appendField(new B.FieldNumber(10,0,1000,1),'TIMES').appendField('번 반복하기');
    this.appendStatementInput('DO').setCheck('Script').hwLabel_='반복할 명령';
    command(this);this.setTooltip('컴파일할 때 지정한 횟수만큼 펼칩니다. 한 틱 안에서 실행합니다.');
  }};
  for(const key of ['if','ifelse']){
    B.Blocks['hw_'+key]={init(){
      operand(this,'COND','조건',true).appendField('만약');
      this.appendDummyInput().appendField('이라면');
      this.appendStatementInput('DO').setCheck('Script').hwLabel_='참일 때';
      if(key==='ifelse')this.appendStatementInput('ELSE').setCheck('Script').appendField('아니면').hwLabel_='거짓일 때';
      command(this);this.setTooltip('조건에 맞는 쪽의 변수와 출력 값을 고릅니다.');
    }};
  }

  // 편집기 저장 형식에서 매크로를 펼친다. 가상 블록 객체 공유가 wire 공유를 보존한다.
  // opts.sourceMap 을 넣으면 각 가상 블록에 원래 블록판 위치(sourcePath)를 적고 펼친 목록 전체(sourceNodes)를 함께 돌려준다.
  function expand(state,opts={}) {
    const sourceMapOpt=!!opts.sourceMap;
    // opts.instanceNames(기본 꺼짐): 반복·내 블록 호출로 펼친 부품마다 '어느 반복 번호·어느 호출에서 나왔나' 꼬리표(inst)를 단다.
    // 꺼져 있으면 아래 envStack 은 안 쓰이고 회로는 예전과 바이트 단위로 같다.
    const instOpt=!!opts.instanceNames,envStack=[];
    const instOf=()=>{const top=envStack[envStack.length-1];if(!top)return undefined;const {env,stack}=top;
      const loops=Object.keys(env).filter(k=>k!=='__instance').map(k=>k+'='+env[k]).join(',');
      const parts=[];if(loops)parts.push('반복 '+loops);if(stack.length)parts.push('호출 '+(env.__instance||'')+' '+stack.join('>'));
      return parts.length?parts.join(' / '):undefined;};
    // 원래 블록판에서의 위치: [최상위 번호, 'inputs', 입력 이름, 'block', ...] · 문장 연결은 ['next','block'] · 정의 목록은 ['extraState','definitions',번호].
    // 내 블록의 준비 문장은 ['extraState','setup'] 아래로 이어진다.
    const pathOf=new Map();
    if(sourceMapOpt){
      const walk=(b,p)=>{if(!b)return;pathOf.set(b,p);
        for(const[n,io]of Object.entries(b.inputs||{})){if(io?.block)walk(io.block,[...p,'inputs',n,'block']);if(io?.shadow)walk(io.shadow,[...p,'inputs',n,'shadow']);}
        if(b.next?.block)walk(b.next.block,[...p,'next','block']);
        (b.extraState?.definitions||[]).forEach((d,k)=>walk(d,[...p,'extraState','definitions',String(k)]));
        if(b.extraState?.setup)walk(b.extraState.setup,[...p,'extraState','setup']);};
      (state.blocks?.blocks||[]).forEach((b,i)=>walk(b,[String(i)]));
    }
    const pth=(b,more)=>sourceMapOpt?[...(pathOf.get(b)||[]),...(more||[])]:undefined;
    let serial=0,steps=0,instance=0;const all=[],roots=[],names=new Map(),groups=new Map(),functions=new Map();
    const srcId=new WeakMap();let srcN=0;const genId=b=>{if(!srcId.has(b))srcId.set(b,'src'+srcN++);return srcId.get(b);};
    const error=(b,m)=>{const e=new Error(m);e.blockId=b?(b.id??genId(b)):undefined;throw e;};
    function integer(expr,env,b){
      const tokens=String(expr).match(/[가-힣A-Za-z_][가-힣A-Za-z_0-9]*|\d+|[()+*\-%]|\S/g)||[];let k=0;
      function atom(){let t=tokens[k++],v;if(t==='-')v=-atom();else if(t==='('){v=sum();if(tokens[k++]!==')')error(b,'번호 식의 괄호를 확인하세요.');}else if(/^\d+$/.test(t||''))v=Number(t);else if(Object.hasOwn(env,t))v=env[t];else error(b,'번호 식은 반복 번호와 정수의 덧셈, 뺄셈, 곱셈, 나머지(%)만 쓰세요: '+expr);return v;}
      function product(){let v=atom();while(tokens[k]==='*'||tokens[k]==='%'){if(tokens[k++]==='*')v*=atom();else{const m=atom();if(m<=0)error(b,'번호 식의 나머지(%) 뒤 수는 1 이상이어야 합니다: '+expr);v=((v%m)+m)%m;}}return v;}
      function sum(){let v=product();while(tokens[k]==='+'||tokens[k]==='-'){if(tokens[k++]==='+')v+=product();else v-=product();}return v;}
      const v=sum();if(k!==tokens.length||!Number.isSafeInteger(v))error(b,'번호 식은 안전한 정수여야 합니다: '+expr);return v;
    }
    const key=(b,env)=>JSON.stringify([String(b.fields?.NAME||'').trim(),...['I','J'].slice(0,Number(b.fields?.DIM||0)).map(n=>integer(b.fields[n],env,b))]);
    function node(b,children={},fields=b.fields||{},extra=b.extraState||{},pth2){
      if(++steps>100000)error(b,'펼친 블록이 너무 많습니다. 반복 범위를 줄여 주세요.');
      const n={children,type:b.type,id:b.id||'expanded'+serial++,count_:extra.count??2,gateCount_:extra.gateCount??1,isEnabled:()=>true,getFieldValue:k=>typeof fields[k]==='boolean'?(fields[k]?'TRUE':'FALSE'):(fields[k]??''),getInputTargetBlock:k=>children[k]||null,spec:extra.ports||null};if(pth2!==undefined)n.sourcePath=pth2;if(instOpt){const t=instOf();if(t!==undefined)n.inst=t;}all.push(n);return n;
    }
    function expression(b,env={},args={},stack=[]){
      if(!instOpt)return expression0(b,env,args,stack);
      envStack.push({env,stack});try{return expression0(b,env,args,stack);}finally{envStack.pop();}
    }
    function expression0(b,env={},args={},stack=[]){
      if(!b||b.disabled||b.enabled===false)error(b,'비어 있는 값 연결이 있습니다.');
      const f=b.fields||{},child=n=>{try{return expression(b.inputs?.[n]?.block||b.inputs?.[n]?.shadow,env,args,stack);}catch(e){e.blockId ||= (b.id??genId(b));throw e;}};
      const keyName=b.type?.startsWith('hw_')?b.type.slice(3):'';
      if(Object.hasOwn(operators,keyName)){
        const op=operators[keyName][1];
        if(['and','or','not'].includes(op)){
          for(const n of (op==='not'?['A']:['A','B'])){
            if(!b.inputs?.[n]?.block)error(b,'연산에서 비교 블록을 골라 빈 조건 칸에 넣으세요.');
          }
        }
        const args={A:child('A')};
        if(op!=='not')args.B=child('B');
        const type=['add','subtract','multiply'].includes(op)?'hw_arithmetic':'hw_decision';
        return node({...b,type},args,{MODE:op},{},pth(b));
      }
      if(b.type==='hw_divide'){
        const d=Number(f.DIVISOR);
        if(!Number.isFinite(d)||d===0||!Number.isFinite(Math.fround(1/d)))error(b,'나눌 수는 0이 아닌 유한한 상수여야 합니다.');
        return node({...b,type:'hw_arithmetic'},{A:child('A')},{MODE:'scale',SCALE:1/d},{},pth(b));
      }
      if(b.type==='hw_sensor')return node({...b,type:'hw_input'},{},{NAME:f.NAME,MIN:0,MAX:100,INITIAL:0,INTEGER:true,GRID:''},{},pth(b));
      if(b.type==='hw_var')return script.get(variableKey(b))||zero(b);
      if(b.type==='hw_get'){const k=key(b,env);if(!names.has(k))error(b,'먼저 이름을 정해 주세요: '+f.NAME+(Object.hasOwn(env,f.NAME)?' (반복 번호 '+f.NAME+' 는 값이 아니라 번호입니다. 비교·계산에 쓰려면 정수식('+f.NAME+') 으로 감싸세요)':''));return names.get(k);}
      if(b.type==='hw_arg'){if(!Object.hasOwn(args,f.NAME))error(b,'없는 매개 이름입니다: '+f.NAME);return args[f.NAME];}
      if(b.type==='hw_cell'){
        const group=groups.get(f.NAME),g=group?.cells,r=integer(f.I,env,b),c=integer(f.J,env,b);
        if(!g||r<0||r>=g.length||c<0||c>=g[0].length)error(b,'입력 묶음 이름과 행, 열 범위를 확인하세요.');
        const cell=g[r][c],s=group.sentinel;
        if(!s)return cell;
        // 행과 열이 정해진 뒤 그 칸의 식만 만든다. 끝값이면 비교와 고르기를 생략한다.
        const v=s.values[r*g[0].length+c],num=x=>node({...b,type:'hw_number'},{},{VALUE:x},undefined,pth(b));
        let x=cell;
        if(v!==s.edge){
          const cmp=s.below?{A:num(s.edge),B:cell}:{A:cell,B:num(s.edge)};
          const cond=node({...b,type:'hw_decision'},cmp,{MODE:'>'},undefined,pth(b));
          x=node({...b,type:'hw_decision'},{C:cond,A:num(v),B:cell},{MODE:'select'},undefined,pth(b));
        }
        return node({...b,type:'hw_arithmetic'},{A:x,B:num(s.edge)},{MODE:s.below?'max':'min'},undefined,pth(b));
      }
      if(b.type==='hw_integer')return node({...b,type:'hw_number'},{},{VALUE:integer(f.EXPR,env,b)},undefined,pth(b));
      if(b.type==='hw_call'){
        const def=functions.get(f.NAME);if(!def)error(b,'내 블록을 먼저 정의해 주세요: '+f.NAME);
        if(stack.includes(f.NAME))error(b,'내 블록은 자기 자신을 다시 부를 수 없습니다: '+f.NAME);
        const params=String(def.fields.PARAMS||'').split(',').map(s=>s.trim()).filter(Boolean);
        if(new Set(params).size!==params.length||params.length!==(b.extraState?.count??2))error(b,'매개 이름과 입력 개수를 확인하세요.');
        const passed=Object.fromEntries(params.map((p,i)=>{let v=child('V'+i);const spec=def.extraState?.ports?.inputs?.[i];if(spec)v=node({...b,type:'hw_port'},{VALUE:v},{SPEC:JSON.stringify(spec)},undefined,pth(b,['inputs','V'+i,'block']));return [p,v];}));
        const ints={...env,__instance:'호출'+instance++};for(const [p,v]of Object.entries(passed)){delete ints[p];if(v.type==='hw_number'&&Number.isSafeInteger(Number(v.getFieldValue('VALUE'))))ints[p]=Number(v.getFieldValue('VALUE'));}
        const savedNames=new Map(names);
        if(def.extraState?.setup)statements(def.extraState.setup,ints,passed,[...stack,f.NAME]);
        let result=expression(def.inputs?.VALUE?.block,ints,passed,[...stack,f.NAME]);if(def.extraState?.ports?.output)result=node({...b,type:'hw_port'},{VALUE:result},{SPEC:JSON.stringify(def.extraState.ports.output),ASSERT:'TRUE'},undefined,pth(b));if(def.extraState?.setup){names.clear();for(const [k,v]of savedNames)names.set(k,v);}
        return result;
      }
      // 우선순위(첫번째참): hw_many 의 priority 모드. 입력 V0..V(2n) = 조건0 값0 조건1 값1 ... 기본. 고르기를 뒤에서부터 겹친 것과 같은 망이다.
      if(b.type==='hw_many'&&f.MODE==='priority'){
        const count=b.extraState?.count??3;
        if(count%2!==1)error(b,'우선순위(첫번째참)는 (조건, 값) 짝과 마지막 기본값이라 입력 수가 홀수여야 합니다(지금 '+count+'개). 마지막 하나는 조건 없는 기본값입니다.');
        for(const k of Object.keys(b.inputs||{}))if(/^V\d+$/.test(k)&&Number(k.slice(1))>=count&&(b.inputs[k]?.block||b.inputs[k]?.shadow))error(b,'개수('+count+')보다 번호가 큰 입력 '+k+'이 연결돼 있어 조용히 빠집니다. 개수를 늘리거나 연결을 지우세요.');
        const vs=Array.from({length:count},(_,i)=>child('V'+i));let out=vs[count-1];
        for(let k=(count-1)/2-1;k>=0;k--)out=node({...b,type:'hw_decision'},{C:vs[2*k],A:vs[2*k+1],B:out},{MODE:'select'},undefined,pth(b));
        return out;
      }
      // 사이(x, 아래, 위): 아래 <= x 이고 x <= 위. 크거나같다 둘과 그리고 하나로 펼친다(x 는 한 번만 읽어 선을 나눠 쓴다).
      if(b.type==='hw_decision'&&f.MODE==='between'){
        const x=child('A'),lo=child('B'),hi=child('C'),dec=(mode,a,bb)=>node({...b,type:'hw_decision'},{A:a,B:bb},{MODE:mode},undefined,pth(b));
        return dec('and',dec('>=',x,lo),dec('>=',hi,x));
      }
      // 사이미만(x, 아래, 위): 아래 <= x 이고 x < 위. 크거나같다 하나, 크다 하나(위 > x), 그리고 하나로 펼친다.
      if(b.type==='hw_decision'&&f.MODE==='between_lt'){
        const x=child('A'),lo=child('B'),hi=child('C'),dec=(mode,a,bb)=>node({...b,type:'hw_decision'},{A:a,B:bb},{MODE:mode},undefined,pth(b));
        return dec('and',dec('>=',x,lo),dec('>',hi,x));
      }
      if(b.type==='hw_many'||b.type==='hw_fold'){
        let values=[];let offset=0;
        if(b.type==='hw_fold'){const a=integer(f.A,env,b),z=integer(f.B,env,b);offset=a;if(Math.abs(z-a)>10000)error(b,'번호 목록 범위를 줄여 주세요.');for(let i=a;a<=z?i<=z:i>=z;i+=a<=z?1:-1)values.push(expression(b.inputs?.VALUE?.block,{...env,[f.VAR]:i},args,stack));}
        else{const count=b.extraState?.count??3;
          for(const k of Object.keys(b.inputs||{}))if(/^V\d+$/.test(k)&&Number(k.slice(1))>=count&&(b.inputs[k]?.block||b.inputs[k]?.shadow))error(b,'개수('+count+')보다 번호가 큰 입력 '+k+'이 연결돼 있어 조용히 빠집니다. 개수를 늘리거나 연결을 지우세요.');
          values=Array.from({length:count},(_,i)=>child('V'+i));}
        const constant=v=>node({...b,type:'hw_number'},{},{VALUE:v},undefined,pth(b));
        const decision=(mode,a,bb,c)=>node({...b,type:'hw_decision'},{A:a,B:bb,C:c},{MODE:mode},undefined,pth(b));
        if(f.MODE==='first'){let out=constant(-1);for(let i=values.length-1;i>=0;i--)out=decision('select',constant(offset+(b.type==='hw_fold'&&integer(f.B,env,b)<offset?-i:i)),out,values[i]);return out;}
        if(!values.length)return constant(f.MODE==='and'?1:0);
        while(values.length>1){const next=[];for(let i=0;i<values.length;i+=2)next.push(i+1<values.length?decision(f.MODE,values[i],values[i+1]):values[i]);values=next;}return values[0];
      }
      const ownPath=pth(b);
      if(b.type==='hw_memory'&&stack.length)b={...b,fields:{...f,NAME:env.__instance+'/'+f.NAME}};
      return node(b,Object.fromEntries(Object.keys(b.inputs||{}).map(n=>[n,child(n)])),b.fields||{},b.extraState||{},ownPath);
    }
    // Assignment updates a binding, not the expression that previously supplied
    // it. At the end of a branch, merge only the changed wires with a select.
    let script=new Map();
    const variableKey=b=>{
      const name=String(b.fields?.NAME||'').trim();
      if(!name)error(b,'변수 또는 출력 이름을 넣어 주세요.');
      return (b.type==='hw_emit'?'out:':'var:')+name;
    };
    const zero=b=>node({...b,type:'hw_number'},{},{VALUE:0},{},pth(b));
    function scriptStep(b,env,args,stack){
      const get=name=>{
        const entry=b.inputs?.[name],v=entry?.block||entry?.shadow;
        if(!v)error(b,name==='COND'?'연산에서 초록색 비교 블록(0 > 50)을 골라 조건 칸에 넣으세요.':'값을 연결하세요.');
        return expression(v,env,args,stack);
      };
      if(b.type==='hw_start')return;
      if(b.type==='hw_repeat'){
        const n=Number(b.fields?.TIMES);
        if(!Number.isInteger(n)||n<0||n>1000)error(b,'반복 횟수는 0~1000 사이 정수로 넣으세요.');
        for(let i=0;i<n;i++){
          if(++steps>100000)error(b,'반복 횟수를 줄여 주세요.');
          statements(b.inputs?.DO?.block,env,args,stack);
        }
      }else if(b.type==='hw_if'||b.type==='hw_ifelse'){
        const c=get('COND'),prior=script;
        script=new Map(prior);statements(b.inputs?.DO?.block,env,args,stack);
        const yes=script;
        script=new Map(prior);
        if(b.type==='hw_ifelse')statements(b.inputs?.ELSE?.block,env,args,stack);
        const no=script;
        script=prior;
        for(const k of new Set([...yes.keys(),...no.keys()])){
          const a=yes.get(k),d=no.get(k);
          if(a!==d)script.set(k,node({...b,type:'hw_decision'},{C:c,A:a||zero(b),B:d||zero(b)},{MODE:'select'},{},pth(b)));
        }
      }else{
        const k=variableKey(b),v=get('VALUE');
        script.set(k,b.type==='hw_change'?node({...b,type:'hw_arithmetic'},{A:script.get(k)||zero(b),B:v},{MODE:'add'},{},pth(b)):v);
      }
    }
    function statements(b,env={},args={},stack=[]){for(;b;b=b.next?.block){if(b.disabled||b.enabled===false)continue;const f=b.fields||{};
      if(isCommand(b)){scriptStep(b,env,args,stack);}
      else if(b.type==='hw_function'){ /* 정의는 실행 전에 수집한다. */ }
      else if(b.type==='hw_let'){const k=key(b,env);if(!String(f.NAME||'').trim())error(b,'이름을 넣어 주세요.');if(names.has(k))error(b,'같은 이름을 두 번 정했습니다: '+f.NAME);if(!b.inputs?.VALUE?.block)error(b,'이름에 붙일 값 연결이 비어 있습니다.');const v=expression(b.inputs.VALUE.block,env,args,stack);names.set(k,v);roots.push(v);}
      else if(b.type==='hw_loop'){
        const a=Number(f.A),z=Number(f.B);if(!Number.isSafeInteger(a)||!Number.isSafeInteger(z)||Math.abs(z-a)>10000)error(b,'반복 양 끝은 정수 상수로 넣고 범위를 10000 이하로 줄여 주세요.');
        for(let i=a;a<=z?i<=z:i>=z;i+=a<=z?1:-1){if(++steps>100000)error(b,'반복이 너무 많습니다.');const saved=new Map([...names].filter(([k])=>JSON.parse(k).length===1));try{statements(b.inputs?.DO?.block,{...env,[f.VAR]:i},args,stack);}finally{for(const k of names.keys())if(JSON.parse(k).length===1)names.delete(k);for(const [k,v]of saved)names.set(k,v);}}
      }else if(b.type==='hw_group'){
        const rows=Number(f.ROWS),cols=Number(f.COLS);if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||cols<1||rows*cols>10000||groups.has(f.NAME))error(b,'입력 묶음 이름과 크기를 확인하세요.');
        const s=b.extraState?.sentinel;
        if(s){
          const lo=s.below?s.edge:Number(f.MIN),hi=s.below?Number(f.MAX):s.edge;
          if(typeof s.below!=='boolean'||!Number.isFinite(s.edge)||!(s.below?f.MIN<lo:f.MAX>hi)||
             !Array.isArray(s.values)||s.values.length!==rows*cols||s.values.some(v=>!Number.isFinite(v)||v<lo||v>hi))
            error(b,'입력 묶음의 없음 표시와 칸별 대신 값의 개수와 범위를 확인하세요.');
        }
        const cells=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>node({...b,type:'hw_input'},{},{...f,NAME:f.NAME+'['+r+','+c+']',GRID:''},undefined,pth(b))));
        groups.set(f.NAME,{cells,sentinel:s});
      }else roots.push(expression(b,env,args,stack));
    }}
    function collect(b){if(!b||b.disabled||b.enabled===false)return;if(b.type==='hw_function'){const name=b.fields?.NAME;if(!String(name||'').trim())error(b,'내 블록 이름을 넣어 주세요.');if(functions.has(name)){const previous=functions.get(name),clean=v=>JSON.stringify(v,(k,x)=>['id','x','y'].includes(k)?undefined:x);if(!b.extraState?.libraryId||previous.extraState?.libraryId!==b.extraState.libraryId||clean(previous)!==clean(b))error(b,'같은 내 블록 이름을 두 번 정했습니다.');}else functions.set(name,b);}for(const i of Object.values(b.inputs||{}))collect(i.block);for(const d of b.extraState?.definitions||[])collect(d);collect(b.next?.block);}
    (state.blocks?.blocks||[]).forEach(collect);
    // 위에서 아래, 왼쪽에서 오른쪽 순서. 연결된 문장은 next 순서.
    const ordered=[...(state.blocks?.blocks||[])].sort((a,b)=>(a.y||0)-(b.y||0)||(a.x||0)-(b.x||0));
    const isCommand=b=>b.type?.startsWith('hw_')&&commands.includes(b.type.slice(3));
    const hasStart=ordered.some(b=>b.type==='hw_start');
    for(const b of ordered){
      if(hasStart && isCommand(b) && b.type!=='hw_start' && !b.disabled && b.enabled!==false)
        error(b,'떨어진 명령을 깃발 아래에 붙여 주세요.');
      if(b.type==='hw_start'&&(b.disabled||b.enabled===false))continue;
      if(ordered.length===1 && !isCommand(b) && b.type?.startsWith('hw_') &&
        scriptTypes.includes(b.type.slice(3)) && !b.disabled && b.enabled!==false){
        // A single expression is also a useful runnable circuit.
        script.set('out:결과',expression(b));
      }else statements(b);
    }
    for(const [key,value] of script){
      if(key.startsWith('out:'))roots.push(node({type:'hw_output',id:value.id},{VALUE:value},{NAME:key.slice(4)},{},value.sourcePath));
    }
    // 기억 칸 갈래별 갱신(기본 꺼짐: 조건 입력 WHEN 을 쓴 기억 줄이 있을 때만 일한다). 같은 이름의 기억 줄(맨 바깥 문장)을 쓴 순서대로 모아
    // 고르기(조건0, 다음값0, 고르기(조건1, 다음값1, ... 기본)) 하나로 합친다. 기본 = 조건 없는 줄의 다음값(맨 끝에만), 없으면 그 칸의 지금 값(유지).
    (function mergeMemoryUpdates(){
      const groups=new Map();
      for(const r of roots)if(r.type==='hw_memory'&&(r.children.WHEN||r.children.NEXT)){const k=String(r.getFieldValue('NAME')).trim();if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
      const declKeys=['MIN','MAX','INITIAL','INTEGER','GRID'];
      for(const [name,g] of groups){
        if(!g.some(r=>r.children.WHEN))continue;
        for(const r of g)if(!r.children.NEXT)error(r,'조건을 단 기억 줄에는 다음값이 필요합니다: '+name);
        const plain=g.filter(r=>!r.children.WHEN);
        if(plain.length>1)error(plain[1],'조건 없는 다음값은 한 번만 쓸 수 있습니다(조건을 단 줄들의 기본값): '+name);
        if(plain.length&&plain[0]!==g[g.length-1])error(plain[0],'조건 없는 줄(기본값) 뒤에 같은 이름의 줄이 더 있으면 닿지 않습니다. 조건 없는 줄을 맨 끝에 쓰세요: '+name);
        for(const r of g.slice(1))for(const k of declKeys)if(String(r.getFieldValue(k))!==String(g[0].getFieldValue(k)))error(r,'같은 이름의 기억 줄은 최소·최대·처음·정수 선언이 모두 같아야 합니다: '+name+' (다른 항목: '+k+')');
        const first=g[0],hold=()=>node({type:'hw_memory',id:first.id},{},Object.fromEntries(['NAME',...declKeys].map(k=>[k,first.getFieldValue(k)])),undefined,first.sourcePath);
        let out=plain.length?plain[0].children.NEXT:hold();
        for(let i=g.length-1;i>=0;i--){const r=g[i];if(!r.children.WHEN)continue;out=node({type:'hw_decision',id:r.id},{C:r.children.WHEN,A:r.children.NEXT,B:out},{MODE:'select'},undefined,r.sourcePath);}
        delete first.children.WHEN;first.children.NEXT=out;
        for(const r of g.slice(1)){const i=roots.indexOf(r);if(i>=0)roots.splice(i,1);}
      }
    })();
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
    roots.forEach(mark);for(const b of names.values())mark(b);for(const g of groups.values())g.cells.flat().forEach(mark);
    const ws={getAllBlocks:()=>all.filter(b=>keep.has(b))};
    ws.names=names;   // 추적(--trace)용: 정하기 이름 -> 식 블록. 회로에는 opts.traceNames 가 켜졌을 때만 옮긴다.
    if(sourceMapOpt)ws.sourceNodes=all;
    return ws;
  }
  function toCircuit(workspace,inputs=[]){
    const link=linkRefs(B.serialization.workspaces.save(workspace),{}),flat=expand(link.state);
    try{const c=compileFlat(flat,inputs);if(workspace.learnedConnections_?.length)c.learnedConnections=workspace.learnedConnections_;return linked(c,link);}catch(e){const b=flat.getAllBlocks().find(b=>b.id===e.blockId);if(b)e.blockId=b.originId;throw e;}
  }
  // 압축 조립(packedAssembly, 기본 꺼짐): 라이브러리 참조(libraryRef)가 있을 때만 "풀기 -> 해시 검사 -> (연결) -> 연결 뒤 검사" 를 거친다. 참조가 없으면 아래 둘은 아무 것도 안 해서 출력은 예전과 같다. web/packlink.js.
  function linkRefs(state,opts){const L=root.HWPackLink;if(!L||!L.hasRefs(state))return {state};const r=L.resolve(state,opts.libraryResolver||root.HWBlocks.libraryResolver);return {state:r.state,report:r.report};}
  function linked(c,link){if(!link.report)return c;const r=root.HWPackLink.checkLinked(c,root.HWCore,link.state);if(!r.ok)throw new Error('라이브러리 압축 조립 연결 뒤 검사 실패: '+r.problems.join(' / '));
    Object.defineProperty(c,'packLink',{value:{...link.report,...r,ok:true},enumerable:false,configurable:true});return c;}
  function compileState(state,inputs=[],opts={}){const link=linkRefs(state,opts),flat=expand(link.state,opts);try{const c=compileFlat(flat,inputs,opts);if(state.learnedConnections?.length)c.learnedConnections=state.learnedConnections;if(opts.sourceMap)c.sourceMap=blockSourceMap(flat,c);return linked(c,link);}catch(e){const b=flat.getAllBlocks().find(b=>b.id===e.blockId);if(b)e.blockId=b.originId;throw e;}}
  // 출처 지도: 회로 부품 id -> {blockId(원래 블록 id·originId), blockType, path(원래 블록판에서 그 블록까지의 위치)}.
  function blockSourceMap(flat,circuit){
    const byId=new Map();
    for(const n of flat.sourceNodes||[])if(!byId.has(n.originId))byId.set(n.originId,n);
    const out={};
    for(const p of circuit.parts){if(!p.blockId||!byId.has(p.blockId))continue;const n=byId.get(p.blockId);out[p.id]={blockId:n.originId,blockType:n.type,path:n.sourcePath||[]};}
    return out;
  }
  const types = [...scriptTypes.map(t=>'hw_'+t),'hw_port','hw_vector','hw_lane','hw_fold','hw_let','hw_get','hw_loop','hw_integer','hw_group','hw_cell','hw_function','hw_arg','hw_call','hw_many','hw_direction','hw_input', 'hw_number', 'hw_arithmetic', 'hw_decision', 'hw_table', 'hw_memory', 'hw_output'];
  function compileFlat(workspace, inputs = [], opts = {}) {
    const P=root.HWPorts,H=root.HWCore,adapters=[],known=new Map(),bundles=new Map();
    // fastAdapters(기본 꺼짐): 맞춤 연결을 얕은 망으로 낸다(web/ports.js). 켠 쪽에서만 같은 값 상수를 맞춤 연결끼리 나눠 쓴다.
    const fastAdapters=opts.fastAdapters??root.HWBlocks.fastAdapters===true,adapterConsts=new Map();
    const partInst = {}; // 기본 꺼짐(instanceNames): 부품 id -> 반복·호출 꼬리표. 꺼져 있으면 비어 있어 결과에 안 붙는다.
    const parts = [], cells = [], outputs = [], onehot = [], cache = new Map(), sources = new Map();
    const blocks = workspace.getAllBlocks(false).filter(b => b.isEnabled());
    const add = p => { const id = 'p' + parts.length; parts.push({id, ...p});
      if(['compare','boolean','and','or','not'].includes(p.op))known.set(id,P.bool);
      if(p.op==='constant')known.set(id,{kind:Number.isInteger(p.value)?'int':'real',min:p.value,max:p.value,grid:Number.isInteger(p.value)?1:null});
      return id; };
    let partIndex=null,partIndexLen=0,partOrder=null;
    const specMemo=new Map();
    function spec(v){if(Array.isArray(v))return bundles.get(v)||{kind:'vector',n:v.length};if(known.has(v))return known.get(v);
      if(typeof v==='string'&&specMemo.has(v))return specMemo.get(v);
      let program=null,partial=false;
      // v가 부품 목록에 있으면 v에게서 닿는 부분 회로만 만들어 타입을 잇는다. 전체를 다시 접는 것보다 빠르고 결과는 같다.
      if(typeof v==='string'){
        if(!partIndex){partIndex=new Map();partOrder=new Map();} // 부품은 접는 동안 늘기만 한다. 새 것만 덧붙인다.
        for(let i=partIndexLen;i<parts.length;i++){partIndex.set(parts[i].id,parts[i]);partOrder.set(parts[i].id,i);}
        partIndexLen=parts.length;
        if(partIndex.has(v)){partial=true;
          const want=new Set([v]),stack=[v];
          const scan=o=>{if(typeof o==='string'){if(partIndex.has(o)&&!want.has(o)){want.add(o);stack.push(o);}}
            else if(Array.isArray(o))for(const x of o)scan(x);
            else if(o&&typeof o==='object')for(const x of Object.values(o))scan(x);};
          while(stack.length)scan(partIndex.get(stack.pop()));
          try{
            program=H.compile({version:1,parts:[...want].sort((x,y)=>partOrder.get(x)-partOrder.get(y)).map(id=>parts[partOrder.get(id)]),cells:cells.filter(c=>want.has(c.id)).map(c=>({...c,...(c.policy===3?{next:c.id}:{})})),outputs:[]});
          }catch(e){
            const m=e&&e.message||'';
            if(!/없는 부품 참조|칸에 등록되지 않은 원천|칸 이름이 비었거나|방향 입력/.test(m))throw e;
            program=null;partial=false; // 부분 회로가 좁아 생긴 구멍만 전체 접기로 되돌린다.
          }
        }
      }
      if(!program)program=H.compile({version:1,parts,cells:cells.map(c=>({...c,...(c.policy===3?{next:c.id}:{})})),outputs:[]});
      for(const [id,w]of program.wire)if(!known.has(id))known.set(id,P.fromFact(program.facts[w]));
      const res=known.get(v);
      if(partial)specMemo.set(v,res); // 닫힌 부품 묶음은 불변이라 부분 접기 결과와 메모 값은 뒤에 부품이 늘어나도 그대로다.
      return res;
    }
    function adapt(v,target,b,assertOnly=false,manual=false){const fail=m=>{const e=new Error(m);e.blockId=b.originId||b.id;throw e;};
      target=P.validate(target);
      if(assertOnly){if(!P.compatible(spec(v),target))fail('내 블록 결과가 선언한 출력 규격과 다릅니다.');return v;}
      return P.adapt(v,target,{enabled:manual||root.HWBlocks.autoConnect!==false,strictRange:root.HWBlocks.strictRange===true,...(fastAdapters?{fast:true,constant:x=>{const k=Object.is(x,-0)?'-0':x;if(!adapterConsts.has(k))adapterConsts.set(k,add({op:'constant',value:x}));return adapterConsts.get(k);}}:{}),spec,add,tag:(v,s)=>Array.isArray(v)?bundles.set(v,s):known.set(v,s),fail,record:(kind,from,to)=>{if(!manual)adapters.push({kind,from,to,blockId:b.originId||b.id});}});
    }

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
      cache.set(b.id,group.members[index]);known.set(group.members[index],P.bool);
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
        { const diff = ['policy', 'initial', 'min', 'max', 'grid'].filter(k => c[k] !== cell[k]); if (diff.length) fail(b,'같은 이름의 칸 선언이 다릅니다: ' + name + ' (다른 항목: ' + diff.map(k => ({policy: '입력/기억 종류', initial: '처음', min: '최소', max: '최대', grid: '정수·격자'}[k])).join(', ') + '. 같은 이름의 입력/기억 선언은 읽는 줄과 다음값 줄에서 최소·최대·처음·정수를 똑같이 써야 합니다)'); }
        cache.set(b.id, c.id);
      } else {
        cell.id = add({op: 'source',blockId:b.originId||b.id}); if(b.inst!==undefined)partInst[cell.id]=b.inst; sources.set(name, cell); cells.push(cell); cache.set(b.id, cell.id);
      }
    }
    for(const c of cells)known.set(c.id,{kind:c.grid>=1?(c.min>=0&&c.max<=1?'bool':'int'):'real',min:c.min,max:c.max,grid:c.grid??null});
    const active = new Set();
    function read(b) {
      if (!b || !b.isEnabled()) throw new Error('비어 있는 값 연결이 있습니다.');
      if (cache.has(b.id)) return cache.get(b.id);
      if (active.has(b.id)) throw new Error('순환 연결입니다.'); active.add(b.id);
      const g = n => { try { return read(b.getInputTargetBlock(n)); } catch(e) { e.blockId ||= b.id; throw e; } };
      if(b.type==='hw_vector'){const v=Array.from({length:b.count_},(_,i)=>g('V'+i));if(v.some(Array.isArray))fail(b,'묶음 안에는 숫자 선을 넣어 주세요.');
        const same=onehot.some(g=>g.members.length===v.length&&g.members.every((id,i)=>id===v[i]));
        const ps=v.map(id=>parts.find(p=>p.id===id)),base=ps[0]?.a;
        const encoded=ps.every((p,i)=>p?.op==='compare'&&p.relation==='=='&&p.a===base&&parts.find(q=>q.id===p.b)?.value===i)&&base&&spec(base).grid>=1&&spec(base).min>=0&&spec(base).max<v.length;
        if(same||encoded)bundles.set(v,{kind:'onehot',n:v.length});
        cache.set(b.id,v);active.delete(b.id);return v;}
      if(b.type==='hw_lane'){const v=g('VALUE'),i=number(b,'INDEX');if(!Array.isArray(v)||!Number.isInteger(i)||i<0||i>=v.length)fail(b,'묶음 칸 번호를 확인하세요.');cache.set(b.id,v[i]);active.delete(b.id);return v[i];}
      if(b.type==='hw_port'){const v=adapt(g('VALUE'),JSON.parse(field(b,'SPEC')),b,field(b,'ASSERT')==='TRUE',field(b,'MANUAL')==='TRUE');cache.set(b.id,v);active.delete(b.id);return v;}
      const raw=g, port=(n,s)=>adapt(raw(n),s,b);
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
        if (['and','or','not'].includes(mode)) { p={op:mode,a:port('A',P.bool)}; if(mode!=='not') p.b=port('B',P.bool); }
        else if (mode === 'select') p = {op: 'select', condition: (spec(g('C')).grid>=1?port('C',P.bool):g('C')), yes: g('A'), no: g('B')};
        else if (mode === 'boolean') p = {op: 'boolean', value: g('A')};
        else if (mode === '!=') { const eps = field(b, 'EPSILON').trim() !== '' ? {epsilon: number(b, 'EPSILON')} : {}; p = {op: 'not', a: add({op: 'compare', relation: '==', a: g('A'), b: g('B'), ...eps, blockId: b.originId || b.id})}; }
        else { p = mode === '<' || mode === '<=' ? {op: 'compare', relation: mode === '<' ? '>' : '>=', a: g('B'), b: g('A')} : {op: 'compare', relation: mode, a: g('A'), b: g('B')}; if (field(b, 'EPSILON').trim() !== '') p.epsilon = number(b, 'EPSILON'); }
      } else if (b.type === 'hw_table') p = {op: 'index', index: g('INDEX'), candidates: Array.from({length: b.count_}, (_, i) => g('V' + i))};
      else throw new Error('값으로 쓸 수 없는 블록입니다.');
      if(Object.values(p).some(Array.isArray)&&!['affine','reglu','index'].includes(p.op))fail(b,'숫자 연결에는 묶음을 바로 넣을 수 없습니다. 칸 읽기나 포트 규격을 쓰세요.');
      const id = add({...p,blockId:b.originId||b.id}); if(b.inst!==undefined)partInst[id]=b.inst; cache.set(b.id, id); active.delete(b.id); return id;
    }
    for (const b of blocks) {
      if (b.type === 'hw_memory' && b.getInputTargetBlock('WHEN')) fail(b,'조건=은 맨 바깥 문장으로 쓴 기억 줄(같은 이름 여러 줄)에서만 쓸 수 있습니다: '+field(b,'NAME'));
      if (b.type === 'hw_memory' && b.getInputTargetBlock('NEXT')) {
        const c = sources.get(field(b, 'NAME').trim());
        if (c.next) fail(b,'다음값은 이름마다 한 곳에서 연결하세요: ' + c.name);
        c.next = adapt(read(b.getInputTargetBlock('NEXT')),{kind:c.grid>=1?'int':'real',min:c.min,max:c.max,grid:c.grid},b);
      }
      if (b.type === 'hw_output') { try { const v=read(b.getInputTargetBlock('VALUE')),name=field(b,'NAME').trim();if(Array.isArray(v))v.forEach((id,i)=>outputs.push({name:name+'['+i+']',value:id}));else outputs.push({name,value:v}); } catch(e) {e.blockId ||= b.id;throw e;} }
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
    const result={version:1,parts,cells,outputs,inputs,...(onehot.length?{onehot}:{}),adapters};
    const program=H.compile(result),ids=new Set(parts.map(p=>p.id));result.ports=Object.fromEntries([...program.wire].filter(([id])=>ids.has(id)).map(([id,w])=>[id,known.get(id)||P.fromFact(program.facts[w])]));
    const describe=v=>Array.isArray(v)?bundles.get(v)||{kind:'vector',n:v.length}:result.ports[v]||known.get(v);
    if(Object.keys(partInst).length)result.partInst=partInst;
    // traceNames(기본 꺼짐): 정하기 이름(번호 있으면 이름[i][j]) -> 그 식의 부품 id. 틱별 추적(hw.js run --trace)이 읽는다. 켜지 않으면 회로는 예전과 같다.
    if(opts.traceNames&&workspace.names){const tn={};for(const [k,node] of workspace.names){const [nm,...ix]=JSON.parse(k),v=cache.get(node.id);if(typeof v==='string')tn[nm+ix.map(i=>'['+i+']').join('')]=v;}result.traceNames=tn;}
    result.blockPorts=blocks.map(b=>({blockId:b.originId||b.id,type:b.type,output:describe(cache.get(b.id)),inputs:Object.fromEntries(Object.entries(b.children||{}).filter(([,v])=>v).map(([k,v])=>[k,describe(cache.get(v.id))]))}));
    return result;
  }
  function fromCircuit(workspace, circuit) {
    workspace.learnedConnections_=circuit.learnedConnections||[];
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
  function libraryWorkspace(item){const block=(type,fields={},inputs={},extraState)=>({type,fields,inputs,...(extraState?{extraState}:{})});const values=item.ports.inputs.map((s,i)=>{if(s.kind==='onehot')return block('hw_vector',{},Object.fromEntries(Array.from({length:s.n},(_,k)=>['V'+k,{block:block('hw_direction',{NAME:'x'+i,N:s.n,INDEX:k})}])),{count:s.n});s=root.HWPorts.normalize(s);return block('hw_input',{NAME:'x'+i,MIN:s.min,MAX:s.max,INITIAL:s.default??Math.max(s.min,0),INTEGER:['int','bool','index'].includes(s.kind)?'TRUE':'FALSE',GRID:''});});return {blocks:{blocks:[item.definition,block('hw_output',{NAME:'결과'},{VALUE:{block:block('hw_call',{NAME:item.name},Object.fromEntries(values.map((v,i)=>['V'+i,{block:v}])),{count:values.length})}})]}};}
  root.HWBlocks = {libraryWorkspace,types, toCircuit, fromCircuit, compileState, expand};
})(globalThis);
