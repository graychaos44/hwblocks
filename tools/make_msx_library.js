'use strict';
// 메탈슬러그 X 선수 셋이 매번 손으로 짠 상태 부품 5개를 표준 라이브러리 부품으로 만든다(분류 state 에 덧붙임, 기존 부품은 건드리지 않음).
// 이미 있는 것: 토글(toggle) · 상승 순간(rising) · 하강 순간(falling) · 바뀐 순간(changed) · 카운터 상한(counter) · 쿨다운(cooldown).
// 새로 만든 것: 리셋 달린 카운터(counter_reset) · 이전 값(prev_value) · 올라갔나(increased) · 내려갔나(decreased) · N틱마다(every_n).
// 부품 정의는 기존 블록(계산·판단·기억)만 쓴다. 코어는 바꾸지 않는다. 기준 규칙은 tools/msx_rules.js (망을 부르지 않는 일반 수식).
// 실행: node tools/make_msx_library.js   (library/state/ 의 새 부품 파일·시험 파일과 library/index.json 의 새 항목만 다시 쓴다)
const store = require('./lib_store.js'), fs = require('node:fs'), H = require('../web/hwcore.js'), B = require('./block_state.js');
const {b, workspace} = require('./make_library.js');
const {helpers: h} = require('./make_scratch_library.js');
const {S, ge, gt, eq, and, or, not, add, mn, memi, stateful, x, seq, int, bool} = h;
const items = [];
function add_(id, name, description, inputs, output, value, rows) {
  const params = inputs.map((_, i) => 'x' + i);
  const definition = b('hw_function', {NAME: name, PARAMS: params.join(',')}, {VALUE: value}, {libraryId: id, ports: {inputs, output}});
  items.push({id, category: 'state', name, description, ports: {inputs, output}, definition, rows});
}
const n = v => b('hw_number', {VALUE: v});
// 같은 부품을 범위 두 벌로 만든다. 'narrow'(예전 id, 값 -16..16 · 세기 0..16) 는 그대로 두고, 'wide'(id 끝에 _w, 값 -1024..1023 · 세기·상한 0..1023 · N 1..1023)를 덧붙인다.
// 게임 숫자(수백 픽셀, 90칸 세기)에는 wide 를 쓴다. 회로 크기는 docs/MSX_FEEDBACK_1210.md 표.
const SIZES = {narrow: {id: '', tag: '', vlo: -16, vhi: 16, cnt: 16}, wide: {id: '_w', tag: ' 넓게', vlo: -1024, vhi: 1023, cnt: 1023}};
for (const [kind, Z] of Object.entries(SIZES)) {
  const sfx = Z.id, lim = {...int(0, Z.cnt), default: 5}, everyN = {...int(1, Z.cnt), default: 4}, val = int(Z.vlo, Z.vhi), cntR = int(0, Z.cnt);
  const wideNote = kind === 'wide' ? ' (넓은 판: 값 ' + Z.vlo + '..' + Z.vhi + ', 세기·상한 0..' + Z.cnt + ')' : '';
  const clampv = v => Math.max(Z.vlo, Math.min(Z.vhi, v));
  // 리셋 달린 카운터: 리셋이 오면 0(리셋이 이김), 아니면 켜진 틱마다 하나씩 늘리고 상한에서 멈춤. 출력은 이번 틱 처리 뒤의 값.
  {
    const f = r => S(x(1), n(0), mn(add(r('횟수'), x(0)), x(2)));
    const top = kind === 'wide' ? 1000 : 16;
    add_('counter_reset' + sfx, '카운터 리셋' + Z.tag, '켜진 틱마다 하나씩 늘리고 상한(세 번째 입력)에서 멈춥니다. 리셋(두 번째 입력)이 오면 그 틱에 바로 0 이 되고, 리셋과 증가가 같이 오면 리셋이 이깁니다. 출력은 이번 틱 처리 뒤의 값입니다. 상한을 낮추면 그 틱에 새 상한으로 내려갑니다.' + wideNote,
      [bool, bool, lim], cntR, stateful({'횟수': [0, Z.cnt, 0]}, r => ({'횟수': f(r)}), f),
      seq(80, i => [+(i < 40 ? i % 3 !== 2 : i !== 60), +(i === 9 || i === 10 || i === 20 || i === 30 || i === 31 || i === 70), i < 24 ? 5 : i < 40 ? 3 : i < 48 ? 0 : i < 72 ? top : 2]));
  }
  // 이전 값: 한 틱 전에 들어온 값. 처음 틱은 0.
  const scale = kind === 'wide' ? 60 : 1;
  add_('prev_value' + sfx, '이전 값' + Z.tag, '한 틱 전에 들어온 값입니다. 처음 틱은 0 입니다(두 틱 전 값은 delay2).' + wideNote, [val], val, memi('이전', Z.vlo, Z.vhi, 0, x(0)),
    seq(48, i => [clampv(([0, 3, 3, -5, 16, -16, 0, 7][i % 8] + (i >= 24 ? (i % 5) - 2 : 0)) * scale + (kind === 'wide' && i % 7 === 0 ? (i % 2 ? 1023 : -1024) : 0))]));
  // 올라갔나 / 내려갔나: 앞 틱 값(처음 0)과 비교해 커졌으면 / 작아졌으면 1. 같으면 둘 다 0. (0 에서 1 로 바뀐 순간만 잡는 것은 rising, 1 에서 0 은 falling)
  const trendRows = () => seq(48, i => [clampv(([0, 0, 2, 2, 5, 3, 3, -4, -4, 16, -16, -16, 1, 0][i % 14] + (i >= 28 ? (i % 4) - 1 : 0)) * scale + (kind === 'wide' && i % 11 === 0 ? (i % 2 ? 1023 : -1024) : 0))]);
  add_('increased' + sfx, '올라갔나' + Z.tag, '앞 틱 값보다 커졌으면 1 입니다. 처음 앞 값은 0 입니다. 값이 같거나 작아지면 0 입니다.' + wideNote, [val], bool, gt(x(0), memi('이전', Z.vlo, Z.vhi, 0, x(0))), trendRows());
  add_('decreased' + sfx, '내려갔나' + Z.tag, '앞 틱 값보다 작아졌으면 1 입니다. 처음 앞 값은 0 입니다. 값이 같거나 커지면 0 입니다.' + wideNote, [val], bool, gt(memi('이전', Z.vlo, Z.vhi, 0, x(0)), x(0)), trendRows());
  // N틱마다: 리셋 뒤(또는 마지막 1 뒤) N 번째 틱에 1. 리셋이 온 틱은 0 이고 세기가 다시 시작.
  {
    const pulse = r => and(not(x(0)), ge(add(r('센 수'), n(1)), x(1)));
    const nexts = r => ({'센 수': S(or(x(0), pulse(r)), n(0), mn(add(r('센 수'), n(1)), n(Z.cnt)))});
    const big = kind === 'wide' ? 1023 : 16;
    add_('every_n' + sfx, 'N틱마다' + Z.tag, '리셋(첫 번째 입력)이 오거나 마지막으로 1 이 나온 뒤 N(두 번째 입력, 1부터 ' + Z.cnt + ')번째 틱마다 1 입니다. 리셋이 온 틱은 0 이고 세기는 그 틱부터 새로 시작합니다. N 이 1 이면 매 틱 1 입니다.' + wideNote,
      [bool, everyN], bool, stateful({'센 수': [0, Z.cnt, 0]}, nexts, pulse),
      seq(kind === 'wide' ? 96 : 64, i => [+(i === 20 || i === 21 || i === 45), i < 24 ? 4 : i < 40 ? 1 : i < 52 ? 3 : i < 80 ? big : 7]));
  }
}
if (require.main === module) {
  const prev = store.listing(), ids = new Set(items.map(i => i.id));
  const keep = prev.items.filter(i => !ids.has(i.id)), written = [];
  for (const it of items) {
    const {rows, ...item} = it;
    try { item.network = H.statistics(H.compile(B.compileState(workspace(item)))); } catch (e) { throw Error(item.id + ': ' + e.message); }
    const pairs = [], st = {};
    for (const input of rows) pairs.push({input, expected: require('./library_rules.js').rule(item.id, input, st)});
    if (pairs.length < 20) throw Error(item.id + ' 시험 쌍이 ' + pairs.length + '개입니다');
    const dir = 'library/' + item.category; fs.mkdirSync(dir, {recursive: true});
    store.writePart(item.category + '/' + item.id + '.json', item);
    fs.writeFileSync(dir + '/' + item.id + '.test.json', JSON.stringify({rule: item.id, sequential: true, pairs}, null, 2) + '\n');
    written.push(store.entryFromItem(item));
  }
  store.writeListing({...prev, items: [...keep, ...written]});
  console.log('메탈슬러그 피드백 상태 부품 ' + written.length + '개 작성: ' + written.map(e => e.id + '(층 ' + e.network.layers + ', 가중치 ' + e.network.weights + ')').join(' '));
}
module.exports = {items};
