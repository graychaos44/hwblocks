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
    flag:'M4 22V3 M5 3C11 -1 14 8 21 3V15C14 20 11 11 5 15Z',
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
    start:'깃발을 클릭했을 때',emit:'출력 보내기',sensor:'입력 신호',repeat:'반복하기',if:'만약',ifelse:'만약 아니면',
    set:'변수 정하기',change:'변수 바꾸기',var:'변수 값',
    plus:'더하기',minus:'빼기',times:'곱하기',divide:'나누기',
    gt:'크다',lt:'작다',eq:'같다',both:'그리고',either:'또는',invert:'아니다',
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
  const fieldNames={TIMES:'반복 횟수',NAME:'이름',VALUE:'값',MODE:'연산',DIM:'번호 개수',I:'첫 번호',J:'둘째 번호',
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
      if(target?.isShadow() && target.type==='hw_number'){
        const line=el('label','row-field',title),value=el('input');
        value.type='number';value.step='any';value.value=target.getFieldValue('VALUE');
        value.onchange=()=>{if(!target.isDisposed()&&value.value!=='')target.setFieldValue(value.value,'VALUE');};
        line.append(value);content.append(line,choice(title+'에 식 넣기','',()=>follow(()=>picker(input.connection,false)),'plus'));
      }else if(target) {
        const d=describe(target);
        content.append(choice(d.name,title+' · '+d.label,()=>follow(()=>inspect(target)),d.kind,d.kind));
      } else {
        content.append(choice(title+' 연결','블록 선택',()=>follow(()=>picker(input.connection)),'plus'));
      }
    }
    const next=block.getNextBlock();
    if(next)content.append(choice(describe(next).name,'다음 블록',()=>follow(()=>inspect(next)),'child'));
    else if(block.nextConnection)content.append(choice('다음 블록 붙이기','',()=>follow(()=>picker(block.nextConnection,!block.nextConnection.getCheck()?.includes('Script'))),'plus'));
  }

  function addBlock(state,socket,drop) {
    if (socket?.getSourceBlock().isDisposed() || (socket?.isConnected()&&!socket.targetBlock().isShadow())) return;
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
      } else if(drop){
        const p=block.getRelativeToSurfaceXY();
        block.moveBy(drop.x-p.x-12/ws.scale,drop.y-p.y-20/ws.scale);
      } else {
        block.moveBy(24,(Number.isFinite(bounds?.bottom)?bounds.bottom:0)+40);
      }
    } finally {Blockly.Events.setGroup(false);}
    if(drop)return;
    if(socket && canvas && phone.matches)frameStack();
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
  const basic=[
    ['이벤트','#e9a600',['start']],
    ['입출력','#428bf1',['emit','sensor']],
    ['제어','#f59b16',['repeat','if','ifelse']],
    ['연산','#48b759',['plus','minus','times','divide','gt','lt','eq','both','either','invert']],
    ['변수','#fa792f',['set','change','var','number']]
  ];
  const {template,items:lessons}=window.HWLessons;
  function lesson(which){
    const item=lessons.find(x=>x.id===which);
    if(!item)return;
    app.load(structuredClone(item.data));
  }

  // Wait for Blockly to measure the full stack and its new child reporters.
  function frameStack(){
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(tab!==0 || !canvas || ws.isDragging() || ws.getTopBlocks(false).length!==1)return;
      const rect=ws.getBlocksBoundingBox(),m=ws.getMetrics();
      const bottom=phone.matches && m.viewHeight<490 ? 62:0;
      const h=Math.max(1,m.viewHeight-bottom);
      const scale=Math.min(1,(m.viewWidth-40)/Math.max(1,rect.right-rect.left),
                         (h-38)/Math.max(1,rect.bottom-rect.top));
      ws.setScale(Math.max(.3,scale));
      ws.scroll((m.viewWidth-(rect.right+rect.left)*ws.scale)/2,
                (h-(rect.bottom+rect.top)*ws.scale)/2);
    }));
  }

  let templates=[],groups=[],advanced=false;
  const library=button('library',()=>picker(),'전체 검색');
  library.prepend(icon('blocks'));
  const toggle=button('switch-set',()=>{
    advanced=!advanced;
    buildRail();
    syncPalette();
    resize();
  });
  const collapse=button('collapse',()=>{folded=!folded;syncPalette();resize();});
  let folded=false,showing=false,current;
  function buildRail(){
    rail.replaceChildren();templates=[];folded=false;
    groups=(advanced?categories:basic).map(([title,color,types])=>{
      const item=button('category',()=>selectGroup(group),title);
      const group={item,first:'hw_'+types[0]};
      item.style.setProperty('--dot',color);
      item.dataset.first=group.first;
      rail.append(item);
      templates.push({kind:'label',text:title,gap:12});
      for(const type of types)templates.push({kind:'block',...template(type),gap:advanced?24:13});
      return group;
    });
    current=groups[0];
    toggle.textContent=advanced?'기본 블록':'회로 부품';
    toggle.prepend(icon(advanced?'back':'layers'));
    toggle.setAttribute('aria-pressed',String(advanced));
    rail.append(toggle,library,collapse);
    if(showing){flyout.hide();showing=false;}
  }
  buildRail();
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
      flyout.getFlyoutScale=open?()=>(advanced ? .76 : .83):naturalScale;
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

  // After a drag, a browser may deliver a tap without its synthetic click.
  const add=$('mobile-toolbox-btn');
  const openPicker=()=>{if(!sheet.open)picker();};
  add.onclick=openPicker;
  let tapOrigin;
  add.addEventListener('touchstart',e=>{
    tapOrigin=e.touches.length===1?e.touches[0]:null;
  },{passive:true});
  add.addEventListener('touchend',e=>{
    const start=tapOrigin,end=e.changedTouches[0];
    tapOrigin=null;
    if(!start||!end||e.touches.length||start.identifier!==end.identifier||
       Math.hypot(end.clientX-start.clientX,end.clientY-start.clientY)>10)return;
    if(e.cancelable)e.preventDefault();
    openPicker();
  },{passive:false});
  function enableDrag(button,image,key){
    let down,ghost,closest;
    function clear(){
      if(closest)closest.unhighlight?.();
      closest=null;
      ghost?.remove();ghost=null;down=null;
      sheet.classList.remove('dropping');
    }
    image.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||e.button!==0)return;
      down={x:e.clientX,y:e.clientY,id:e.pointerId};
      image.setPointerCapture(e.pointerId);
    });
    function target(x,y){
      const point=Blockly.utils.svgMath.screenToWsCoordinates(ws,new Blockly.utils.Coordinate(x,y));
      const script=scriptCommands.includes(key);
      const stack=script||legacyCommands.includes(key);
      let match=null,dist=48/ws.scale;
      if(['start','output','function'].includes(key))return {point,match};
      for(const b of ws.getAllBlocks(false)){
        if(b.isShadow()||b.isCollapsed())continue;
        const connections=b.inputList.map(i=>i.connection);
        if(stack)connections.push(b.nextConnection);
        for(const c of connections){
          if(!c||(c.isConnected()&&!c.targetBlock().isShadow()))continue;
          if(stack?c.type!==Blockly.ConnectionType.NEXT_STATEMENT:c.type!==Blockly.ConnectionType.INPUT_VALUE)continue;
          const check=c.getCheck();
          if(stack && script!==Boolean(check?.includes('Script')))continue;
          if(check?.includes('Boolean')&&!predicates.includes(key))continue;
          const d=Math.hypot(c.x-point.x,c.y-point.y);
          if(d<dist){dist=d;match=c;}
        }
      }
      return {point,match};
    }
    image.addEventListener('pointermove',e=>{
      if(!down||e.pointerId!==down.id)return;
      if(!ghost){
        if(Math.hypot(e.clientX-down.x,e.clientY-down.y)<9)return;
        ghost=image.cloneNode(true);
        ghost.classList.add('carried');sheet.append(ghost);sheet.classList.add('dropping');
      }
      ghost.style.left=(e.clientX-12)+'px';ghost.style.top=(e.clientY-21)+'px';
      const {match}=target(e.clientX,e.clientY);
      if(closest!==match){closest?.unhighlight?.();closest=match;closest?.highlight?.();}
    });
    image.addEventListener('pointerup',e=>{
      if(!down||e.pointerId!==down.id)return;
      if(!ghost){clear();return;}
      const {point,match}=target(e.clientX,e.clientY);
      const r=$('blockly').getBoundingClientRect();
      clear();
      const preventTap=ev=>{ev.preventDefault();ev.stopImmediatePropagation();};
      button.addEventListener('click',preventTap,{once:true,capture:true});
      setTimeout(()=>button.removeEventListener('click',preventTap,true),400);
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return;
      sheet.close();addBlock(template(key),match,point);
    });
    image.addEventListener('pointercancel',clear);
    image.addEventListener('lostpointercapture',()=>{if(down)clear();});
  }
  // Render each thumbnail with the same renderer and template as the canvas.
  // Keep its blocks off the actual undo stack, outside the circuit.
  let samples;
  const thumbnails=new Map();
  function preview(key,state=template(key)){
    if(thumbnails.has(key))return thumbnails.get(key).cloneNode(true);
    if(!samples){
      const host=el('div','sample-host');host.setAttribute('aria-hidden','true');document.body.append(host);
      samples=Blockly.inject(host,{renderer:'circuit',readOnly:true,sounds:false,scrollbars:false,media:ws.options.pathToMedia});
    }
    Blockly.Events.disable();
    try{
      const block=Blockly.serialization.blocks.append(state,samples);
      for(const b of block.getDescendants(false).reverse())b.render();
      const root=block.getSvgRoot(),box=root.getBBox(),svg=document.createElementNS(root.namespaceURI,'svg');
      const g=root.cloneNode(true);
      g.removeAttribute('transform');
      for(const node of [g,...g.querySelectorAll('[id],[data-id]')]){
        node.removeAttribute('id');node.removeAttribute('data-id');node.removeAttribute('tabindex');
      }
      svg.append(g);
      svg.setAttribute('class','block-sample');
      svg.setAttribute('aria-hidden','true');
      svg.setAttribute('viewBox',[box.x-2,box.y-2,box.width+4,box.height+4].join(' '));
      svg.setAttribute('width',Math.ceil((box.width+4)*.79));
      svg.setAttribute('height',Math.ceil((box.height+4)*.79));
      thumbnails.set(key,svg);
      block.dispose(false);
      return svg.cloneNode(true);
    }finally{Blockly.Events.enable();}
  }

  const scriptCommands=['set','change','repeat','if','ifelse','emit'];
  const legacyCommands=['let','group','loop'];
  const predicates=['gt','lt','eq','both','either','invert'];
  const keywords={plus:'+ 더하기 덧셈',minus:'- 빼기 뺄셈',times:'× * 곱하기 곱셈',divide:'÷ / 나누기 나눗셈',
    start:'시작 깃발',gt:'>',lt:'<',eq:'=',number:'상수 숫자',arithmetic:'계산 더하기',decision:'판단 조건',emit:'결과 출력'};
  function picker(socket,more){
    if(more===undefined){
      const owner=socket?.getSourceBlock().type.slice(3);
      more=socket?categories.some(([, ,keys])=>keys.includes(owner)):advanced;
    }
    if(socket?.type===Blockly.ConnectionType.NEXT_STATEMENT)more=!socket.getCheck()?.includes('Script');
    if(socket?.getCheck()?.includes('Boolean'))more=false;
    const finder=el('div','finder'), search=el('input'),items=el('div','options');
    search.type='search';search.placeholder='블록 또는 라이브러리 검색';
    search.setAttribute('aria-label',search.placeholder);finder.append(search);
    const pane=el('div','chooser'),nav=el('div','picker-rail');
    const statement=socket?.type===Blockly.ConnectionType.NEXT_STATEMENT;
    const condition=socket?.getCheck()?.includes('Boolean');
    if(condition)more=false;
    if(statement)more=!socket.getCheck()?.includes('Script');
    function allowed(key){
      if(!socket)return true;
      if(statement)return (socket.getCheck()?.includes('Script')?scriptCommands:legacyCommands).includes(key);
      if(condition)return predicates.includes(key);
      return ![...scriptCommands,...legacyCommands,'output','function','start'].includes(key);
    }
    const byGroup=groups=>groups.map(([title,color,types])=>[title,color,types.filter(allowed)]);
    const basics=byGroup(basic), extras=byGroup(categories);
    const standard=['start','emit','sensor','repeat','if','ifelse','plus','gt','set','change','var','number'].filter(allowed);
    const quick=['input','number','arithmetic','decision','memory','output'].filter(allowed);
    const sections=[
      ['기본','#3159d5',more?quick:standard],
      ...(more?extras:basics),
      ...(!statement&&!condition?[['라이브러리','#5362a1',['library']]]:[])
    ].filter(([, ,keys])=>keys.length);
    const all=[...basics,...extras].flatMap(([group,,keys])=>keys.map(key=>({group,key})));
    let selected=0;
    sections.forEach(([title,color],index)=>{
      const b=button('category',()=>{selected=index;render();},title);
      b.style.setProperty('--dot',color);
      nav.append(b);
    });
    if(!condition && !statement){
      const sw=button('switch-set',()=>picker(socket,!more),more?'기본 블록':'회로 부품');
      sw.prepend(icon(more?'back':'layers'));nav.append(sw);
    }
    function render(){
      const q=search.value.trim().toLowerCase();nav.hidden=!!q;
      [...nav.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===selected)));
      items.replaceChildren();items.scrollTop=0;
      const keys=q?[...new Set(all.filter(({key,group})=>(names[key]+' '+group+' '+(keywords[key]||'')).toLowerCase().includes(q)).map(b=>b.key))]:sections[selected][2];
      if(keys.length&&!keys.includes('library')){
        const grid=el('div','quick-blocks circuit-renderer classic-theme');
        for(const key of keys){
          const b=button('choice',()=>addBlock(template(key),socket));
          b.dataset.kind=kinds[key]||'variable';b.dataset.block=key;b.title=names[key];
          b.setAttribute('aria-label',names[key]+' 블록 추가');
          const image=preview(key);b.append(image);
          if(canvas&&!socket)enableDrag(b,image,key);
          grid.append(b);
        }
        items.append(grid);
      }
      if(!statement&&!condition&&(q||keys.includes('library'))){
        for(const [id,label] of Object.entries(app.library.categories)){
          const found=app.library.items.filter(i=>i.category===id&&(i.name+' '+label+' '+i.description).toLowerCase().includes(q));
          if(!found.length)continue;
          const section=el('details');section.open=!!q;
          section.append(el('summary','',label+' · '+found.length));
          const populate=()=>{
            if(!section.open||section.children.length>1)return;
            for(const i of found)section.append(choice(i.name,i.description,()=>addBlock(app.defaultCall(i),socket),'layers'));
          };
          section.ontoggle=populate;populate();items.append(section);
        }
      }
      if(!items.childElementCount)items.append(el('p','empty','검색 결과가 없습니다.'));
    }
    pane.append(nav,items);
    search.oninput=render;open(socket?'연결할 블록 선택':'블록 추가',finder,pane);render();
    if(!socket&&canvas)finder.append(el('span','drag-hint','블록을 누르거나 작업판으로 끌어 놓으세요.'));
  }
  function replace(action) {
    if(dirty && !confirm('현재 편집 내용을 새 회로로 바꿀까요? 저장하지 않은 변경 사항은 사라집니다.'))return;
    sheet.close();activate(0);action();
  }
  function downloadLesson(item){
    const url=URL.createObjectURL(new Blob([JSON.stringify(item.data,null,2)+'\n'],{type:'application/json'}));
    const link=el('a');link.href=url;link.download=item.file;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function guideQuestion(question,text){
    const box=el('details','guide-faq');
    box.append(el('summary','',question),el('p','',text));
    return box;
  }
  function showGuide(){
    const section=el('div','guide');
    section.append(el('p','guide-lead','예제를 고르면 완성된 블록과 만드는 순서를 볼 수 있습니다. 직접 열기 전까지 작업판은 그대로입니다.'));
    for(const [index,item] of lessons.entries()){
      const entry=button('guide-card',()=>showLesson(item));
      entry.dataset.guide=item.id;
      const labels=el('span');
      labels.append(el('strong','',item.title),el('small','',item.intro));
      entry.append(el('span','guide-num','0'+(index+1)),labels,icon('right'));
      section.append(entry);
    }
    section.append(el('h3','','막히는 곳부터 찾아보기'));
    for(const pair of [
      ['칸 모양마다 무엇을 넣나요?', '둥근 칸에는 숫자나 식을 넣습니다. 여섯 모서리의 조건 칸에는 연산의 >, <, = 같은 비교를 넣으세요. 위아래 홈으로 명령을 잇고, 반복할 명령은 C자 안에 넣습니다.'],
      ['블록을 잘못 붙였어요.', '아래의 왼쪽으로 굽은 화살표로 되돌리세요. 계산식을 끌어 빼면 원래 숫자 칸이 돌아옵니다. 휴대폰에서 편집 창을 다시 열려면 아래 블록 목록을 누르고 상위 블록부터 찾아가세요.'],
      ['실행과 컴파일은 어떻게 다른가요?', '실행은 한 번 계산해서 출력 표에 값을 보여줍니다. 한 틱은 한 번 더 계산합니다. 컴파일은 블록을 신경망으로 바꾼 뒤 층과 가중치 수를 보여줍니다. 계산 결과는 실행 화면의 값 열에서 읽으세요.'],
      ['변수와 기억 칸은 언제 쓰나요?', '한 번 계산하는 동안 필요한 수는 변수에 넣으세요. 다음 실행에도 남겨야 하면 회로 부품의 기억 칸을 쓰세요. 현재 칸은 지금 읽는 값이고 다음 칸은 다음 틱에 읽을 값입니다. 03과 05를 비교해 보세요.'],
      ['범위, 정수와 격자는 무엇인가요?', '범위는 허용하는 최솟값과 최댓값입니다. 처음값은 그 안에 있어야 합니다. 정수를 켜면 0, 1, 2처럼 셉니다. 소수 간격을 따로 정하지 않을 때는 격자를 비워 두세요.'],
      ['파일을 어떻게 저장하고 다시 여나요?', '⋯ → 블록 작업공간 저장을 누르면 조립 모양이 담긴 blocks.json이 생깁니다. ⋯ → 불러오기에서 이 파일이나 예제 JSON 한 개를 선택하세요. 회로 저장은 컴파일한 회로를 담으므로 편집할 때의 배치가 달라질 수 있습니다.']
    ])section.append(guideQuestion(...pair));
    open('처음 사용하는 분께',section);
  }
  function showLesson(item){
    const index=lessons.indexOf(item);
    const section=el('article','guide lesson'),bar=el('div','guide-top');
    const home=button('guide-home',showGuide,'사용법 목록');home.prepend(icon('back'));
    bar.append(home,el('span','','0'+(index+1)+' / '+String(lessons.length).padStart(2,'0')+' · '+item.kind));
    const board=el('div','guide-demo circuit-renderer classic-theme');
    const image=preview('guide-'+item.id,structuredClone(item.data.blocks.blocks[0]));
    board.append(image);
    const enlarge=button('guide-enlarge',()=>{
      const large=board.classList.toggle('large');
      enlarge.textContent=large?'전체 보기':'블록 확대';
      enlarge.setAttribute('aria-expanded',String(large));
      board.scrollLeft=0;
    },'블록 확대');
    enlarge.setAttribute('aria-expanded','false');
    const actions=el('div','guide-actions');
    const load=button('primary',()=>replace(()=>lesson(item.id)),'예제 열기');
    load.dataset.openLesson=item.id;load.prepend(icon('flag'));
    const save=button('guide-save',()=>downloadLesson(item),'JSON 받기');
    save.dataset.downloadLesson=item.id;save.prepend(icon('save'));
    actions.append(load,save);
    const steps=el('ol','guide-steps');
    for(const step of item.steps)steps.append(el('li','',step));
    const tip=el('aside','guide-try');
    tip.append(el('strong','','직접 바꿔 보기'),el('p','',item.test),el('b','',item.answer));
    const phoneHelp=guideQuestion('휴대폰에서 조립하는 순서',item.touch);
    phoneHelp.open=phone.matches;
    section.append(bar,el('h4','',item.intro),board,enlarge,actions,steps,phoneHelp,tip,el('p','guide-note',item.tip));
    if(index+1<lessons.length){
      const next=button('guide-next',()=>showLesson(lessons[index+1]),'다음 · '+lessons[index+1].title);
      next.append(icon('right'));section.append(next);
    }
    open(item.title,section);
    enlarge.hidden=Number(image.getAttribute('width'))<=board.clientWidth-16;
    if(!enlarge.hidden){
      board.tabIndex=0;
      board.setAttribute('aria-label','블록을 확대한 뒤 좌우로 움직여 보세요.');
    }
  }
  $('guide').onclick=showGuide;
  function conditionHelp(){
    const bar=$('status');
    if(!bar.classList.contains('error')||!bar.dataset.condition)return;
    const b=ws.getBlockById(bar.dataset.condition);
    const slot=b?.inputList.find(i=>i.connection?.getCheck()?.includes('Boolean')&&!i.connection.isConnected());
    if(!slot)return;
    const fix=button('fix-condition',()=>{if(!b.isDisposed()&&!slot.connection.isConnected())picker(slot.connection,false);},'조건 고르기');
    const help=button('show-condition',()=>showLesson(lessons.find(x=>x.id==='threshold')),'조립 방법');
    bar.append(el('br'),fix,help);
  }
  $('m-project').onclick=()=>{
    const fresh=choice('새 회로','빈 작업공간에서 시작',()=>replace(app.blank),'plus');
    fresh.id='new-circuit';
    open('회로 선택',fresh,choice('처음 사용하기','그림 설명과 예제 파일 받기',showGuide,'list'),el('h3','','조립 예제'));
    for(const item of lessons){
      const b=choice(item.title,item.intro,()=>replace(()=>lesson(item.id)),'play');
      b.dataset.lesson=item.id;content.append(b);
    }
    content.append(el('h3','','회로 예제'));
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
  $('examples').onclick=()=>$('m-project').click();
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
    choice('사용법과 예제','블록별 설명과 파일 받기',showGuide,'list'),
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
  let boardPosition;
  function activate(i){
    if(!tab && i && canvas)boardPosition=[ws.scrollX,ws.scrollY];
    const restore=!i && tab && canvas && boardPosition;
    tab=i;
    panels.forEach((p,n)=>{p.hidden=n!==i;});
    $('result-bar').hidden=i===0;
    $('result-title').textContent=i===1?'컴파일 결과':'실행 결과';
    $('compile').setAttribute('aria-pressed',String(i===1));
    $('run').setAttribute('aria-pressed',String(i===2));
    if(i===0) {
      view(canvas);
      if(restore)requestAnimationFrame(()=>{if(!tab && canvas)ws.scroll(...restore);});
    }
    else $('result-title').focus({preventScroll:true});
  }
  function result(i){
    if(app.compilePending || $('tick').disabled || !ws.getTopBlocks(false).length) {
      $('status').hidden=false;
      if(!$('status').querySelector('.fix-condition'))conditionHelp();
      return;
    }
    if(i===2) $('tick').click();
    if($('status').classList.contains('error') && tab!==2)return;
    activate(i);
  }
  $('compile').onclick=()=>result(1);
  $('run').onclick=()=>result(2);
  $('blockly').addEventListener('hwblocks:run',()=>{if(!tab && !sheet.open)$('run').click();});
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
    boardPosition=undefined;dirty=false;limit=60;fitPending=true;list.scrollTop=0;
    $('sequence').checked=app.seriesLength>0;
    const roots=ws.getTopBlocks(false),script=roots.length===1 && roots[0].type==='hw_start';
    canvas=script || !phone.matches || !roots.length;
    if(script)frameStack();
    activate(0);refresh();
    for(const scroll of document.querySelectorAll('main .scroll'))scroll.scrollTop=0;
  });
  new MutationObserver(scheduleRefresh).observe($('metrics'),{childList:true});
  new MutationObserver(scheduleRefresh).observe($('tick'),{attributes:true,attributeFilter:['disabled']});
  phone.addEventListener('change',()=>{fitPending=true;if(tab===0){syncPalette();resize();}});
  activate(0);refresh();
  // Only the built-in examples can be opened from a link, on a fresh workspace.
  const params=new URLSearchParams(location.search);
  if(params.has('guide')){
    const item=lessons.find(x=>x.id===params.get('guide'));
    if(item)showLesson(item);else showGuide();
  }else if(params.has('lesson'))lesson(params.get('lesson'));
})();
