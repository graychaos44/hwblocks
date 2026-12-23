#!/usr/bin/env node
'use strict';
// 학습 연결(learnedConnections) 항목 최소 형식 검사. 새 형식을 정하는 것이 아니라 지금 쓰는 것을 그대로 문서화·검사한다.
// 근거(2026-12-10 저장소 전체 JSON 245개 항목 집계 + 읽는 곳 web/index.html 의 툴팁):
//   - 쓰는 쪽 4갈래: 연결 학습(py/hwblocks_connect.py, id·scene·seed·shape·parameters + accuracy·test_states),
//     재정렬(realign, id·scene·seed·audit·...), 닫힌 꼴(py/hwblocks_closed.py, id·scene·seed·method·...),
//     얼린 어댑터(tools/frozen_adapter_check.py, kind='frozen-rank8'·coreFrozen·rank).
//   - 읽는 쪽: web/index.html 툴팁이 accuracy(0~1, 없으면 '미측정')와 test_states 를 읽고, web/hwcore.js 통계는 개수만 센다.
// 최소 형식:
//   목록 = 객체의 배열(.hwt 는 `학습연결 {"items":[...]}`). 항목 = 객체 하나.
//   식별: id(문자열) 이거나 kind(문자열) 둘 중 하나는 있어야 한다. id 가 있으면 scene(문자열)도 있어야 한다.
//   accuracy 가 있으면 0 이상 1 이하 숫자(퍼센트로 쓰면 오류), test_states 가 있으면 0 이상 정수, seed 가 있으면 정수,
//   rank 가 있으면 1 이상 정수, coreFrozen 이 있으면 참거짓. 그 밖의 키는 자유(조건 지문 등)라 검사하지 않는다.
//   경고: accuracy 만 있고 test_states 가 없음(툴팁이 시험 상태 0개로 보임).
// 쓰는 법: node tools/learned_schema.js <파일.circuit.json|블록.json|.hwt> ...   끝 코드 0 = 오류 없음, 1 = 오류 있음.
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = v => typeof v === 'number' && Number.isInteger(v);
function validate(items) {
  const errors = [], warnings = [];
  if (items === undefined) return {errors, warnings, count: 0};
  if (!Array.isArray(items)) return {errors: ['학습 연결 목록은 배열이어야 합니다(.hwt 는 {"items":[...]})'], warnings, count: 0};
  items.forEach((it, i) => {
    const at = `학습 연결 ${i + 1}번`, e = m => errors.push(`${at}: ${m}`);
    if (!isObj(it)) { e('항목은 객체여야 합니다'); return; }
    const hasId = typeof it.id === 'string' && it.id !== '', hasKind = typeof it.kind === 'string' && it.kind !== '';
    if (!hasId && !hasKind) e('식별 값이 없습니다(id 문자열 또는 kind 문자열 중 하나가 필요합니다)');
    if (it.id !== undefined && !hasId) e('id 는 비어 있지 않은 문자열이어야 합니다');
    if (it.kind !== undefined && !hasKind) e('kind 는 비어 있지 않은 문자열이어야 합니다');
    if (hasId && typeof it.scene !== 'string') e('id 가 있으면 scene(문자열)도 있어야 합니다');
    if (it.accuracy !== undefined && !(typeof it.accuracy === 'number' && Number.isFinite(it.accuracy) && it.accuracy >= 0 && it.accuracy <= 1)) e(`accuracy 는 0 이상 1 이하 숫자여야 합니다(퍼센트가 아님): ${JSON.stringify(it.accuracy)}`);
    if (it.test_states !== undefined && !(isInt(it.test_states) && it.test_states >= 0)) e(`test_states 는 0 이상 정수여야 합니다: ${JSON.stringify(it.test_states)}`);
    if (it.seed !== undefined && !isInt(it.seed)) e(`seed 는 정수여야 합니다: ${JSON.stringify(it.seed)}`);
    if (it.rank !== undefined && !(isInt(it.rank) && it.rank >= 1)) e(`rank 는 1 이상 정수여야 합니다: ${JSON.stringify(it.rank)}`);
    if (it.coreFrozen !== undefined && typeof it.coreFrozen !== 'boolean') e('coreFrozen 은 참거짓이어야 합니다');
    if (it.accuracy !== undefined && it.test_states === undefined) warnings.push(`${at}: accuracy 만 있고 test_states 가 없습니다(툴팁에 시험 상태 0개로 보입니다)`);
  });
  return {errors, warnings, count: items.length};
}
// 읽은 파일(hw_lib.load 결과)에서 학습 연결 목록을 꺼낸다.
const itemsOf = loaded => loaded.kind === 'circuit' ? loaded.circuit.learnedConnections : loaded.state && loaded.state.learnedConnections;
module.exports = {validate, itemsOf};
if (require.main === module) {
  const L = require('./hw_lib.js'), files = process.argv.slice(2);
  if (!files.length) { console.error('쓰는 법: node tools/learned_schema.js <파일> ...'); process.exit(2); }
  let bad = 0;
  for (const f of files) {
    let r; try { r = validate(itemsOf(L.load(f))); } catch (e) { r = {errors: [e.message], warnings: [], count: 0}; }
    console.log(`${f}: 학습 연결 ${r.count}개, 오류 ${r.errors.length}, 경고 ${r.warnings.length}`);
    for (const m of r.errors) console.log('  오류 ' + m);
    for (const m of r.warnings) console.log('  경고 ' + m);
    bad += r.errors.length;
  }
  process.exit(bad ? 1 : 0);
}
