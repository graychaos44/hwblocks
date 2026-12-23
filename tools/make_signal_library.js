'use strict';
// 신호를 시간으로 거르는 부품 signal_gate 를 표준 라이브러리 부품으로 만든다(분류 state 에 덧붙임, 기존 부품은 건드리지 않음).
// 목적: 화면에서 읽은 신호가 한두 틱 번쩍였다 꺼지는 것(불덩이를 탱크로 오인)을 거른다. 신호 칸마다 손으로 짜던 "연속 N틱 + 유지" 규칙을 한 부품으로.
//   입력  strong(센 신호) · weak(약한 신호) · N(켜기: strong 이 N틱 연속) · M(끄기: 켜진 뒤 keep 이 거짓인 틱이 M번 연속) · hold(1 = 켜진 뒤엔 weak 로 유지, 0 = strong 으로 유지)
//   출력  켜짐(0/1). 켜지는 틱에 바로 1(한 틱 늦춤 없음).
// 기준 규칙은 tools/signal_rules.js, 파이썬 판은 py/hwblocks_signal.py(SignalGate), 사용법은 docs/MANUAL.md "신호 거르기".
// 실행: node tools/make_signal_library.js   (library/state/signal_gate* 와 library/index.json 의 새 항목만 다시 쓴다)
const store = require('./lib_store.js'), fs = require('node:fs'), H = require('../web/hwcore.js'), B = require('./block_state.js');
const {b, workspace} = require('./make_library.js');
const {helpers: h} = require('./make_scratch_library.js');
const {S, ge, lt, and, or, add, mn, stateful, x, seq, int, bool, memi} = h;
const n = v => b('hw_number', {VALUE: v});
const items = [];
const NN = int(1, 16), nIn = {...NN, default: 2}, mIn = {...NN, default: 1};
{
  const run = (r) => S(x(0), mn(add(r('센 틱'), n(1)), n(16)), n(0));                                   // strong 이 이어진 틱 수(이번 틱 포함, 16 에서 멈춤)
  const turn = (r) => ge(run(r), x(2));                                                                  // 이번 틱에 N 연속을 채웠나
  const keep = () => S(x(4), x(1), x(0));                                                                // hold 면 약한 신호, 아니면 센 신호
  const gap = (r) => S(turn(r), n(0), S(keep(), n(0), mn(add(r('빈 틱'), n(1)), n(16))));               // 켜진 뒤 keep 이 거짓으로 이어진 틱 수
  const on = (r) => or(turn(r), and(r('켜짐'), lt(gap(r), x(3))));
  const nexts = r => ({'센 틱': run(r), '빈 틱': gap(r), '켜짐': on(r)});
  const value = stateful({'센 틱': [0, 16, 0], '빈 틱': [0, 16, 0], '켜짐': [0, 1, 0]}, nexts, on);
  const inputs = [bool, bool, nIn, mIn, bool];
  const params = inputs.map((_, i) => 'x' + i);
  const definition = b('hw_function', {NAME: '신호 거르기', PARAMS: params.join(',')}, {VALUE: value}, {libraryId: 'signal_gate', ports: {inputs, output: bool}});
  // 시험 입력: 끊기는 신호·번쩍임(1틱)·긴 켜짐·약한 신호만 남는 구간, N·M·hold 를 구간마다 바꿈
  const rows = seq(160, i => {
    const seg = Math.floor(i / 40), t = i % 40;
    const strong = +([1, 1, 0, 1, 1, 1, 0, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1][(t + seg * 7) % 40]);
    const weak = +(strong || t % 5 < 3);
    return [strong, weak, [1, 2, 3, 4][seg] + (t > 30 ? 1 : 0), [1, 2, 3, 1][seg], +(seg % 2 === 1)];
  });
  items.push({id: 'signal_gate', category: 'state', name: '신호 거르기',
    description: '켜기: 센 신호(첫 입력)가 N(세 번째 입력, 1..16)틱 연속이면 그 틱에 바로 1. 끄기: 켜진 뒤 유지 신호가 거짓인 틱이 M(네 번째 입력, 1..16)번 연속이면 0 (M=1 이면 바로). 유지 신호는 유지(다섯 번째 입력)가 1 이면 약한 신호(두 번째 입력), 0 이면 센 신호. 한 틱 번쩍이는 오인(불덩이)을 N>=2 로 거르고, 켜진 뒤 센 조건이 잠깐 깨져도 약한 조건이 이어지면 유지합니다.',
    ports: {inputs, output: bool}, definition, rows});
}
if (require.main === module) {
  const prev = store.listing(), ids = new Set(items.map(i => i.id));
  const keep = prev.items.filter(i => !ids.has(i.id)), written = [];
  for (const it of items) {
    const {rows, ...item} = it;
    try { item.network = H.statistics(H.compile(B.compileState(workspace(item)))); } catch (e) { throw Error(item.id + ': ' + e.message); }
    const pairs = [], st = {};
    for (const input of rows) pairs.push({input, expected: require('./library_rules.js').rule(item.id, input, st)});
    const dir = 'library/' + item.category; fs.mkdirSync(dir, {recursive: true});
    store.writePart(item.category + '/' + item.id + '.json', item);
    fs.writeFileSync(dir + '/' + item.id + '.test.json', JSON.stringify({rule: item.id, sequential: true, pairs}, null, 2) + '\n');
    written.push(store.entryFromItem(item));
  }
  store.writeListing({...prev, items: [...keep, ...written]});
  console.log('신호 거르기 부품 ' + written.length + '개 작성: ' + written.map(e => e.id + '(층 ' + e.network.layers + ', 가중치 ' + e.network.weights + ')').join(' '));
}
module.exports = {items};
