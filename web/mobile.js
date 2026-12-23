/* The canvas, outline and touch picker share one workspace and undo stack. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const phone = matchMedia('(max-width:900px), (max-height:510px) and (max-width:1024px)');
  const app = window.HWApp;
  if (!app) return; // The editor already displays the loading error.
  const ws = app.workspace;
  const panels = [...document.querySelectorAll('main > section.panel')];
  const sheet = $('m-sheet'), content = $('m-content'), list = $('m-outline');
  let tab = 0, canvas = true, dirty = false, limit = 60, refreshId;
  const paths = {
    decide:'M4 5h6a5 5 0 0 1 5 5v9m-4-4 4 4 4-4M10 5h10m-4-4 4 4-4 4',
    back:'M20 12H4m6-6-6 6 6 6',
    number:'M10 4 6 20M18 4l-4 16M4 9h17M3 15h17',
    undo:'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
    redo:'m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2',
    more:'M5 12h.01M12 12h.01M19 12h.01',
    down:'m6 9 6 6 6-6', right:'m9 6 6 6-6 6', close:'M6 6l12 12M6 18 18 6',
    plus:'M12 5v14M5 12h14',minus:'M5 12h14',
    fit:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    list:'M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3',
    board:'M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7M6 14v4h4',
    blocks:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM17.5 14v7M14 17.5h7',
    graph:'M8 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm14-7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 11l8-5M8 13l8 5',
    play:'M6 4.9a1.5 1.5 0 0 1 2.3-1.3l12 7.1a1.5 1.5 0 0 1 0 2.6l-12 7.1A1.5 1.5 0 0 1 6 19.1Z',
    variable:'m8 4H6a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h2m8-16h2a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-2M9 9l6 6M9 15l6-6',
    memory:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0Zm0 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
    output:'M14 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8M10 12h11l-5-5m5 5-5 5',
    input:'M10 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8M3 12h12l-5-5m5 5-5 5',
    math:'M4 7h7M7.5 3.5v7M14 7h6M5 15l5 5M5 20l5-5M14 16h6M14 20h6',
    child:'M5 4v8a3 3 0 0 0 3 3h11m-5-5 5 5-5 5',
    save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10H3zM3 10h18',
    layers:'m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path = document.createElementNS(svg.namespaceURI,'path');
    for (const [k,v] of Object.entries({class:'ico',viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
        'stroke-width':name==='more'?4:1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true})) svg.setAttribute(k,v);
    path.setAttribute('d',paths[name]); svg.append(path); return svg;
  }
  const logo = icon('layers');
  logo.setAttribute('class','brand-icon');
  logo.setAttribute('stroke','none');
  logo.replaceChildren();
  for (const [d,fill] of [['M12 1 23 7 12 13 1 7Z','#557bff'],['M1 9 11 14.5V23L1 17.5Z','#3159dd'],['M23 9 13 14.5V23L23 17.5Z','#162f96']]) {
    const path = document.createElementNS(logo.namespaceURI,'path');
    path.setAttribute('fill',fill); path.setAttribute('d',d); logo.append(path);
  }
  document.querySelector('h1').prepend(logo);
  for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon));
  function el(tag, cls='', text='') {
    const node = document.createElement(tag);
    node.className = cls; node.textContent = text; return node;
  }
  function button(cls, click, text) {
    const b = el('button',cls,text); b.type = 'button'; b.onclick = click; return b;
  }
  function glyph(key) {
    const span = el('span','glyph'); span.append(icon(key)); return span;
  }
  function arrow() {
    const span = el('span','end'); span.append(icon('right')); return span;
  }
  function choice(title, sub, action, key='blocks', kind) {
    const b = button('choice',action), label = el('span','name');
    if (kind) b.dataset.kind = kind;
    label.append(el('strong','',title));
    if (sub) label.append(el('small','',sub));
    b.append(glyph(key),label,arrow());return b;
  }
  function open(title, ...nodes) {
    $('m-sheet-title').textContent = title;
    content.replaceChildren(...nodes);
    if (!sheet.open) sheet.showModal();
    content.scrollTop = 0;
  }
  $('m-close').onclick=()=>sheet.close();
  sheet.onclick = event => {
    if (event.target===sheet && event.clientY < sheet.getBoundingClientRect().top) sheet.close();
  };

  const names = {
    port:'포트 규격',vector:'값 묶음',lane:'묶음의 칸',fold:'목록 계산',let:'이름 정의',get:'이름 참조',
    loop:'반복',integer:'정수',group:'입력 묶음',cell:'묶음 읽기',function:'내 블록 정의',arg:'매개변수',
    call:'내 블록 호출',many:'여러 조건',direction:'방향 입력',input:'입력',number:'숫자',
    arithmetic:'계산',decision:'판단',table:'표 읽기',memory:'기억',output:'출력'
  };
  const kinds = {
    memory:'memory',input:'input',direction:'input',cell:'input',group:'input',output:'output',
    arithmetic:'math',decision:'math',many:'math',number:'number',integer:'math',table:'math'
  };
  function describe(block) {
    const type=block.type.replace(/^hw_/,''),kind=kinds[type]||'variable';
    const label=names[type]||type;
    const name=String(block.getFieldValue('NAME') || block.getField('MODE')?.getText() ||
      block.getField('VALUE')?.getText() || block.getFieldValue('VAR') || label);
    return {name,label,kind};
  }
  function childRow(child) {
    const {kind,label,name}=describe(child);
    const b=button('child',()=>inspect(child)); b.dataset.kind=kind;
    b.append(icon('child'),el('span','tag',label));
    if(name!==label) b.append(el('span','cut',name));
    b.append(arrow()); return b;
  }
  function card(block) {
    const {kind,label,name}=describe(block);
    const group=el('article','node'), key=el('span','name');
    group.dataset.kind=kind;
    const row=button('node-row',()=>inspect(block));
    key.append(el('span','kind',label),el('strong','cut',name));
    row.append(glyph(kind),key,arrow()); group.append(row);
    const children=block.getChildren(false);
    if (children.length) {
      group.append(childRow(children[0]));
      if (children.length>1) group.append(button('child',()=>inspect(block),'연결 '+(children.length-1)+'개 더 보기'));
    }
    return group;
  }
  function outline() {
    const roots=ws.getTopBlocks(true);
    const count=ws.getAllBlocks(false).length;
    const head=el('div','list-head'), label=el('b','','블록');
    label.append(el('span','',count.toLocaleString('ko')));
    head.append(label,el('span','',app.seriesLength ? '예제 입력 '+app.seriesLength+'틱' : '직접 입력'));
    list.replaceChildren(head,...roots.slice(0,limit).map(card));
    if(!roots.length)list.append(el('p','empty','블록 추가를 눌러 첫 블록을 놓으세요.'));
    if(roots.length>limit)list.append(button('',()=>{limit+=60;outline();},'더 보기'));
  }
  function showBlock(block) {
    if (sheet.open) sheet.close();
    view(true);
    requestAnimationFrame(()=>{
      if (block.isDisposed()) return;
      ws.setScale(.9);
      const p=block.getRelativeToSurfaceXY();
      const m=ws.getMetrics();
      ws.scroll(-p.x*ws.scale+Math.max(24,(m.viewWidth-block.getHeightWidth().width*ws.scale)/2),-p.y*ws.scale+Math.max(36,(m.viewHeight-block.getHeightWidth().height*ws.scale)/2-36));
      block.select();
    });
  }
  const fieldNames={NAME:'이름',VALUE:'값',MODE:'연산',DIM:'번호 개수',I:'첫 번호',J:'둘째 번호',
    MIN:'최소',MAX:'최대',INITIAL:'처음값',GRID:'격자 걸음 (선택)',INTEGER:'정수',INDEX:'번호',N:'칸 개수',BIAS:'편향',
    EPSILON:'허용 폭 e (선택, 비우면 정확)',SCALE:'곱할 수',DIVISOR:'나눌 수',LOW:'아래',HIGH:'위',GATE_BIAS:'문 편향',
    VAR:'번호 이름',A:'시작',B:'끝',ROWS:'행',COLS:'열',PARAMS:'매개 (쉼표로)',SPEC:'포트 규격',MANUAL:'직접 넣은 변환',EXPR:'컴파일 정수 식'};
  // 블록 위 글자는 짧은 기호라서, 편집 창에서는 원래 설명을 보인다.
  function fieldLabel(name,hint) {
    const term=/^(G?)W(\d+)$/.exec(name);
    if(term) return (term[1]?'문항 ':'항 ')+(Number(term[2])+1)+' 계수';
    return fieldNames[name] || hint || name;
  }
  function socketTitle(input) {
    const prompt=(input.hwLabel_ || input.fieldRow.map(f=>f.getText()).join(' ')).replace(/\s*\(.*$/,'');
    return (!prompt||prompt==='=')?'값':prompt;
  }
  function inspect(block) {
    if (block.isDisposed()) return;
    const {label,name,kind}=describe(block);
    const form=el('form'), fields=[];
    function follow(action) {
      if(!fields.some(f=>f.read()!==f.initial) || confirm('변경한 값을 적용하지 않고 이동할까요?'))action();
    }
    for(const input of block.inputList) {
      let hint='';
      for(const field of input.fieldRow) {
        if(!field.name) {hint=field.getText();continue;}
        if(!field.isCurrentlyEditable() || !(field instanceof Blockly.FieldTextInput || field instanceof Blockly.FieldNumber ||
          field instanceof Blockly.FieldDropdown || field instanceof Blockly.FieldCheckbox)) continue;
        const wrap=el('label','row-field',fieldLabel(field.name,hint));
        const check=field instanceof Blockly.FieldCheckbox;
        const control=el(field instanceof Blockly.FieldDropdown?'select':'input');
        if(control.localName==='select') {
          for(const [text,value] of field.getOptions(false)) control.add(new Option(String(text),value));
        } else if(check) {
          control.type='checkbox';control.checked=field.getValue()==='TRUE';
        } else if(field instanceof Blockly.FieldNumber) {
          control.type='number';control.step='any';control.required=true;
        }
        if(!check) control.value=field.getValue();
        const read=()=>check?(control.checked?'TRUE':'FALSE'):control.value;
        fields.push({field,read,initial:read()});
        wrap.append(control);form.append(wrap);
      }
    }
    if(fields.length) {
      const save=el('button','primary','변경 적용');save.type='submit';form.append(save);
      form.onsubmit=event=>{
        event.preventDefault();
        const edits=fields.filter(f=>f.read()!==f.initial);
        if(edits.some(f=>f.field.name==='MODE') && block.getChildren(false).length &&
           !confirm('연산을 바꾸면 연결된 블록이 분리될 수 있습니다. 변경할까요?'))return;
        Blockly.Events.setGroup(true);
        try {
          for(const {field,read} of edits) {
            if(block.getField(field.name)===field) field.setValue(read());
          }
        } finally {Blockly.Events.setGroup(false);}
        sheet.close();
      };
    }
    const focus=choice('캔버스에서 편집','연결을 바꾸거나 블록을 옮깁니다.',()=>follow(()=>showBlock(block)),'board',kind);
    open(label===name?name:label+' · '+name,form,focus);
    const parent=block.getParent();
    if(parent) content.append(choice('상위 블록',describe(parent).name,()=>follow(()=>inspect(parent)),'layers'));
    const sockets=block.inputList.filter(input=>input.connection);
    if(sockets.length)content.append(el('h3','','연결'));
    for (const input of sockets) {
      const target=input.connection.targetBlock();
      const title=socketTitle(input);
      if(target) {
        const d=describe(target);
        content.append(choice(d.name,title+' · '+d.label,()=>follow(()=>inspect(target)),d.kind,d.kind));
      } else {
        content.append(choice(title+' 연결','블록 선택',()=>follow(()=>picker(input.connection)),'plus'));
      }
    }
    const next=block.getNextBlock();
    if(next)content.append(choice(describe(next).name,'다음 블록',()=>follow(()=>inspect(next)),'child'));
  }

  function addBlock(state,socket) {
    if (socket?.isConnected() || socket?.getSourceBlock().isDisposed()) return;
    const bounds=ws.getBlocksBoundingBox();
    let block;
    Blockly.Events.setGroup(true);
    try {
      block=Blockly.serialization.blocks.append(state,ws,{recordUndo:true});
      if(socket) {
        const connector=block.outputConnection || block.previousConnection;
        if(!connector || !socket.connect(connector)) {
          block.dispose(false);return;
        }
      } else {
        block.moveBy(24,(Number.isFinite(bounds?.bottom)?bounds.bottom:0)+40);
      }
    } finally {Blockly.Events.setGroup(false);}
    if(socket || !canvas) {
      inspect(block);
      if(!socket)requestAnimationFrame(()=>{list.scrollTop=list.scrollHeight;});
    } else {
      showBlock(block);
      if(phone.matches)inspect(block);
    }
  }

  // The palette holds templates in Blockly's own flyout workspace. It never
  // inserts anything into the circuit until the user drags a block across.
  const rail=$('categories'), flyout=ws.getFlyout(), shelf=flyout.getWorkspace();
  const naturalScale=flyout.getFlyoutScale.bind(flyout);
  const categories=[
    ['입출력','#1764b9',['input','number','output','direction']],
    ['계산','#7746bf',['arithmetic','integer','table']],
    ['판단','#ac3a76',['decision','many']],
    ['기억','#b25c0b',['memory','let','get']],
    ['반복','#aa4e2d',['loop','fold']],
    ['묶음','#00826e',['vector','lane','group','cell']],
    ['내 블록','#5362a1',['function','arg','call','port']]
  ];
  const templates=[];
  const groups=categories.map(([title,color,types])=>{
    const item=button('category',()=>selectGroup(group),title);
    const group={item,first:'hw_'+types[0]};
    item.style.setProperty('--dot',color);
    item.dataset.first=group.first;
    rail.append(item);
    templates.push({kind:'label',text:title,gap:16});
    for(const type of types)templates.push({kind:'block',type:'hw_'+type,gap:24});
    return group;
  });
  const library=button('library',()=>picker(),'전체 검색');
  library.prepend(icon('blocks'));rail.append(library);
  const collapse=button('collapse',()=>{folded=!folded;syncPalette();resize();});
  rail.append(collapse);
  let folded=false, showing=false, current=groups[0];
  function mark(group) {
    current=group;
    for(const g of groups)g.item.setAttribute('aria-pressed',String(g===group && showing));
  }
  function offset(group) {
    const blocks=shelf.getTopBlocks(false);
    const first=blocks.find(b=>b.type===group.first);
    return first ? (first.getRelativeToSurfaceXY().y-blocks[0].getRelativeToSurfaceXY().y)*shelf.scale : 0;
  }
  shelf.addChangeListener(e=>{
    if(!showing || e.type!==Blockly.Events.VIEWPORT_CHANGE)return;
    const {viewTop,viewHeight,scrollHeight}=shelf.getMetrics();
    if(viewTop+viewHeight>=scrollHeight-1 && offset(current)>=viewTop-1)return;
    const active=groups.filter(g=>offset(g)<=viewTop+1).pop();
    if(active && active!==current)mark(active);
  });
  function selectGroup(group) {
    if(folded){folded=false;syncPalette();resize();}
    shelf.scrollbar.setY(offset(group));
    mark(group);
  }
  function syncPalette() {
    const wide=canvas && !phone.matches;
    rail.hidden=!wide;
    $('editor').classList.toggle('wide',wide);
    const open=wide && !folded;
    if(open!==showing) {
      showing=open;
      flyout.autoClose=!open;
      flyout.getFlyoutScale=open?()=>.8:naturalScale;
      if(open) {
        flyout.show(templates);
        selectGroup(current);
      } else flyout.hide();
      ws.resize();
    }
    collapse.title=folded?'블록 펼치기':'블록 접기';
    collapse.setAttribute('aria-label',collapse.title);
    collapse.setAttribute('aria-expanded',String(!folded));
    collapse.replaceChildren(icon(folded?'right':'back'));
    mark(current);
    $('editor').style.setProperty('--shelf',(showing?flyout.getWidth():0)+'px');
  }

  $('mobile-toolbox-btn').onclick=()=>picker();
  // Small samples drawn like the real blocks: oval values, hexagonal 0/1,
  // notched stack, C-shaped loop and flat end blocks. "()" is a round empty
  // slot, "<>" a hexagonal one, "[x]" a field and "{x}" a dropdown.
  const minis={
    input:['round','입력','[입력]','[0]','~','[1]'], number:['round','[0]'],
    output:['end','출력','[결과]','=','()'], direction:['round','방향','[방향]','[4]','칸'],
    arithmetic:['round','()','{+}','()'], integer:['round','정수 식','[i]'], table:['round','목록에서','()','번째'],
    decision:['hex','()','{>}','()'], many:['hex','{모두}','<>','그리고','<>'],
    memory:['round','기억','[기억]','다음','()'], let:['stack','이름','[값]','=','()'], get:['round','꺼내기','[값]'],
    loop:['c','반복','[i]','[0]','~','[3]'], fold:['hex','번호','[i]','{모두 참}','<>'],
    vector:['round','값 묶음','()','()','()'], lane:['round','묶음의 칸','[0]','()'],
    group:['stack','입력 묶음','[판]','[6]','[7]'], cell:['round','묶음','[판]','[r]','[c]'],
    function:['end','내 블록','[계산]','=','()'], arg:['round','매개','[a]'],
    call:['round','부르기','[계산]','()','()'], port:['round','포트','[bool]','=','()']
  };
  function mini(key) {
    const [shape,...parts]=minis[key]||['round',names[key]||key];
    const block=el('span','mini');
    block.dataset.shape=shape; block.setAttribute('aria-hidden','true');
    for(const part of parts) {
      if(part==='()'||part==='<>') block.append(el('span',part==='<>'?'slot hex':'slot'));
      else if(/^\[.*\]$/.test(part)) block.append(el('span','field',part.slice(1,-1)));
      else if(/^\{.*\}$/.test(part)) block.append(el('span','menu',part.slice(1,-1)));
      else block.append(el('span','word',part));
    }
    return block;
  }
  function picker(socket) {
    const finder=el('div','finder'), search=el('input'), items=el('div');
    search.type='search';search.placeholder='블록 또는 라이브러리 검색';
    search.setAttribute('aria-label',search.placeholder); finder.append(search);
    const stack=socket?.type===Blockly.ConnectionType.NEXT_STATEMENT;
    const stacks=['hw_let','hw_group','hw_loop'];
    const allowed=type=>!socket || (stack ? stacks.includes(type)
      : !stacks.includes(type) && !['hw_output','hw_function'].includes(type));
    const pane=el('div','chooser'), nav=el('div','picker-rail');
    const frequent=['input','number','arithmetic','decision','memory','output'];
    const examples={number:'0',input:'0 ~ 1',output:'결과',arithmetic:'더하기',decision:'크다 >',memory:'처음값 0',
      many:'그리고 또는',fold:'모두 참',table:'후보 고르기',loop:'i 0 ~ 3',let:'이름 정의',get:'이름 꺼내기'};
    const blocks=categories.flatMap(([group,color,types])=>types.filter(t=>allowed('hw_'+t)).map(key=>({
      key,group,title:names[key],color:app.palette[key]||color
    })));
    const sections=[
      ['기본','#3159d5',frequent.map(key=>blocks.find(b=>b.key===key)).filter(Boolean)],
      ...categories.map(([title,color])=>[title,color,blocks.filter(b=>b.group===title)]),
      ['라이브러리','#535f7c',stack?[]:app.library.items]
    ].filter(([, ,entries])=>entries.length);
    let selected=0;
    sections.forEach(([title,color],index)=>{
      const b=button('category',()=>{selected=index;render();},title);
      b.style.setProperty('--dot',color);
      nav.append(b);
    });
    function render(){
      const q=search.value.trim().toLowerCase();
      nav.hidden=!!q;
      [...nav.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===selected)));
      items.replaceChildren();
      items.scrollTop=0;
      const [title,,entries]=sections[selected];
      const matches=(q?blocks:entries).filter(b=>b.key && (b.title+' '+b.group+' '+(examples[b.key]||'')).toLowerCase().includes(q));
      if(matches.length) {
        const grid=el('div','quick-blocks');
        for(const {key,title,color} of matches) {
          const b=button('choice',()=>addBlock({type:'hw_'+key},socket));
          b.dataset.kind=kinds[key]||'variable'; b.dataset.block=key;
          b.style.setProperty('--color',color);
          b.setAttribute('aria-label',title+' 블록 추가'+(examples[key]?' · '+examples[key]:''));
          b.append(mini(key),el('strong','',title));
          grid.append(b);
        }
        items.append(grid);
      }
      if(!stack && (q || title==='라이브러리')) {
        for(const [id,label] of Object.entries(app.library.categories)) {
          const found=app.library.items.filter(i=>i.category===id && (i.name+' '+label+' '+i.description).toLowerCase().includes(q));
          if(!found.length)continue;
          const section=el('details');section.open=!!q;
          section.append(el('summary','',label+' · '+found.length));
          const populate=()=>{
            if(!section.open || section.children.length>1)return;
            for(const i of found)section.append(choice(i.name,i.description,()=>addBlock(app.defaultCall(i),socket),'layers'));
          };
          section.ontoggle=populate;populate();items.append(section);
        }
      }
      if(!items.childElementCount)items.append(el('p','empty','검색 결과가 없습니다.'));
    }
    items.className='options';
    pane.append(nav,items);
    search.oninput=render;render();open(socket?'연결할 블록 선택':'블록 추가',finder,pane);
  }
  function replace(action) {
    if(dirty && !confirm('현재 편집 내용을 새 회로로 바꿀까요? 저장하지 않은 변경 사항은 사라집니다.'))return;
    sheet.close();activate(0);action();
  }
  $('m-project').onclick=()=>{
    const fresh=choice('새 회로','빈 작업공간에서 시작',()=>replace(app.blank),'plus');
    fresh.id='new-circuit';
    open('회로 선택',fresh,el('h3','','예제'));
    for(const b of document.querySelectorAll('nav [data-example]')){
      const example=choice(b.textContent,'',()=>replace(()=>b.click()),'blocks');
      example.dataset.load=b.dataset.example;
      content.append(example);
    }
    for(const group of $('preset').querySelectorAll('optgroup')){
      content.append(el('h3','',group.label));
      for(const o of group.children){
        const preset=choice(o.textContent,'',()=>replace(()=>{
          $('preset').value=o.value;$('apply-preset').click();
        }),'layers');
        preset.dataset.preset=o.value;content.append(preset);
      }
    }
  };
  function fileAction(id,title,sub){
    const b=choice(title,sub,()=>{sheet.close();$(id).click();},'save');
    b.dataset.action=id;b.disabled=$(id).disabled || !ws.getTopBlocks(false).length;return b;
  }
  function setting(id,title) {
    const wrap=el('label','row-field',title), toggle=el('input');
    toggle.type='checkbox';toggle.checked=$(id).checked;
    toggle.onchange=()=>{$(id).click();toggle.checked=$(id).checked;};
    wrap.append(toggle);return wrap;
  }
  $('m-menu').onclick=()=>open('파일 및 설정',
    choice('불러오기','작업공간 또는 회로 JSON',()=>replace(()=>$('upload').click()),'folder'),
    fileAction('save-blocks','블록 작업공간 저장','blocks.json'),
    fileAction('save','회로 저장','circuit.json'),
    fileAction('export-library','내 블록 내보내기','라이브러리와 시험 파일'),
    el('h3','','연결 설정'),setting('auto-connect','자동 맞춤 연결'),setting('packed-assembly','압축 조립'),
    el('p','notice','압축 조립을 켜면 새로 추가하는 라이브러리 부품은 참조만 저장합니다.'));
  $('m-undo').onclick=()=>ws.undo(false);
  $('m-redo').onclick=()=>ws.undo(true);
  $('m-shrink').onclick=()=>ws.zoomCenter(-1);
  $('m-grow').onclick=()=>ws.zoomCenter(1);
  $('m-fit').onclick=()=>{if(canvas)ws.zoomToFit();else {fitPending=true;view(true);}};
  $('m-list').onclick=()=>view(false);
  $('m-board').onclick=()=>view(true);
  let fitPending=false;
  function view(on){
    canvas=on;
    $('editor').classList.toggle('canvas',on);
    $('m-list').hidden=!on;
    $('m-board').hidden=on;
    $('m-zoom').hidden=!on;
    list.hidden=on;
    syncPalette();
    if(!on) outline();
    else resize();
  }
  function resize() {
    requestAnimationFrame(()=>{
      if(tab!==0 || !canvas)return;
      Blockly.svgResize(ws);
      if(fitPending && ws.getTopBlocks(false).length)ws.zoomToFit();
      fitPending=false;
    });
  }
  function activate(i){
    tab=i;
    panels.forEach((p,n)=>{p.hidden=n!==i;});
    $('result-bar').hidden=i===0;
    $('result-title').textContent=i===1?'컴파일 결과':'실행 결과';
    $('compile').setAttribute('aria-pressed',String(i===1));
    $('run').setAttribute('aria-pressed',String(i===2));
    if(i===0) view(canvas);
    else $('result-title').focus({preventScroll:true});
  }
  function result(i){
    if(app.compilePending || $('tick').disabled || !ws.getTopBlocks(false).length) {
      $('status').hidden=false;
      return;
    }
    if(i===2) $('tick').click();
    if($('status').classList.contains('error') && tab!==2)return;
    activate(i);
  }
  $('compile').onclick=()=>result(1);
  $('run').onclick=()=>result(2);
  $('back').onclick=()=>activate(0);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !sheet.open && tab)activate(0);
  });
  function refresh() {
    // Resizing mid-drag can shift the first block by the width of the palette.
    if(ws.isDragging())return;
    const empty=!ws.getTopBlocks(false).length;
    $('m-title').textContent=app.title;
    $('m-undo').disabled=!ws.getUndoStack().length;
    $('m-redo').disabled=!ws.getRedoStack().length;
    $('sequence').disabled=app.seriesLength===0;
    if(!app.seriesLength) $('sequence').checked=false;
    $('sequence').parentElement.hidden=!app.seriesLength;
    $('compile').disabled=$('run').disabled=empty || app.compilePending;
    $('editor').classList.toggle('empty-workspace',empty && $('m-undo').disabled && $('m-redo').disabled);
    $('m-fit').disabled=empty;
    $('m-list').disabled=empty;
    if(empty && !canvas)view(true);
    if(!canvas && tab===0)outline();
  }
  function scheduleRefresh(){
    cancelAnimationFrame(refreshId);refreshId=requestAnimationFrame(refresh);
  }
  ws.addChangeListener(e=>{
    if(e.type===Blockly.Events.BLOCK_DRAG && !e.isStart)scheduleRefresh();
    if(e.isUiEvent || e.type===Blockly.Events.FINISHED_LOADING)return;
    dirty=true;scheduleRefresh();
  });
  document.addEventListener('hwblocks:load',()=>{
    dirty=false;limit=60;fitPending=true;list.scrollTop=0;
    $('sequence').checked=app.seriesLength>0;
    canvas=!phone.matches || !ws.getTopBlocks(false).length;
    activate(0);refresh();
    for(const scroll of document.querySelectorAll('main .scroll'))scroll.scrollTop=0;
  });
  new MutationObserver(scheduleRefresh).observe($('metrics'),{childList:true});
  new MutationObserver(scheduleRefresh).observe($('tick'),{attributes:true,attributeFilter:['disabled']});
  phone.addEventListener('change',()=>{fitPending=true;if(tab===0){syncPalette();resize();}});
  activate(0);refresh();
})();
