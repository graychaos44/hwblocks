#!/usr/bin/env node
'use strict';
// MCP 서버(tools/hw_mcp.js) 시험. 서버를 자식 프로세스로 띄워 실제 stdio 로 대화한다.
const cp = require('node:child_process'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.join(__dirname, '..');
const child = cp.spawn('node', [path.join(__dirname, 'hw_mcp.js')], {cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit']});
const waiting = new Map();
let buf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } }
});
let nid = 0;
const rpc = (method, params) => new Promise((res, rej) => {
  const id = ++nid; const t = setTimeout(() => rej(new Error('시간 초과 ' + method)), 60000);
  waiting.set(id, m => { clearTimeout(t); res(m); });
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
});
const call = (name, args) => rpc('tools/call', {name, arguments: args}).then(m => m.result);
const text = r => r.content[0].text;
let total = 0, pass = 0;
const t = (name, cond, extra) => { total++; if (cond) pass++; else console.error('실패: ' + name + (extra ? ' -> ' + String(extra).slice(0, 300) : '')); };

(async () => {
  const hwt = fs.readFileSync(path.join(ROOT, 'examples/hwt/toggle.hwt'), 'utf8');
  let r = await rpc('initialize', {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'check', version: '0'}});
  t('initialize 버전 그대로', r.result.protocolVersion === '2025-03-26' && r.result.serverInfo.name === 'hwblocks', JSON.stringify(r));
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n');
  r = await rpc('ping'); t('ping', r.result && Object.keys(r.result).length === 0);
  r = await rpc('tools/list');
  const names = r.result.tools.map(x => x.name);
  t('도구 13개', names.length === 13 && ['recipes_list', 'recipe_get', 'hw_lib', 'hw_lib_show', 'hw_adapters', 'hw_presets', 'hw_check', 'hw_review', 'hw_run', 'hw_build', 'hw_export', 'hw_convert', 'hw_verify'].every(n => names.includes(n)), names.join(','));
  r = await call('hw_lib', {}); const lib = JSON.parse(text(r));
  t('hw_lib', !r.isError && lib.ok && lib.count > 40, text(r));
  r = await call('hw_lib_show', {id: lib.items[0].id, definition: 'true'});
  t('hw_lib_show 정의(글자열 불)', !r.isError && JSON.parse(text(r)).definitionHwt, text(r));
  r = await call('hw_adapters', {}); t('hw_adapters', !r.isError && JSON.parse(text(r)).count > 0);
  r = await call('hw_presets', {}); t('hw_presets', !r.isError && JSON.parse(text(r)).count > 0);
  r = await call('hw_check', {source: hwt}); t('hw_check source', !r.isError && JSON.parse(text(r)).ok === true, text(r));
  r = await call('hw_run', {source: hwt}); let j = JSON.parse(text(r));
  t('hw_run source', !r.isError && j.tickCount === 40, text(r));
  r = await call('hw_check', {path: 'examples/hwt/toggle.hwt'}); t('hw_check path', !r.isError && JSON.parse(text(r)).ok === true, text(r));
  r = await call('hw_run', {source: hwt, inputs: '[[1],[0],[1]]', ticks: '3'}); j = JSON.parse(text(r));
  t('글자열 배열·수 인자', !r.isError && j.tickCount === 3, text(r));
  r = await call('hw_run', {source: hwt, inputs: [[1], [1]], ticks: 2}); t('진짜 배열 인자', !r.isError && JSON.parse(text(r)).tickCount === 2, text(r));
  r = await call('hw_check', {source: hwt, foo: 1});
  t('모르는 인자 칸 이름', r.isError && /모르는 인자 foo/.test(text(r)) && /path,source/.test(text(r)), text(r));
  r = await call('hw_check', {});
  t('필수 인자 빠짐', r.isError && /path/.test(text(r)) && /source/.test(text(r)), text(r));
  r = await call('hw_lib_show', {});
  t('필수 id 빠짐', r.isError && /필수 인자 id/.test(text(r)), text(r));
  r = await call('hw_check', {source: '이건 틀린 글'});
  t('틀린 .hwt 는 isError', r.isError === true, text(r));
  r = await call('hw_convert', {source: hwt, to: 'circuit'}); t('hw_convert 글 돌려줌', !r.isError && JSON.parse(text(r)).text.includes('{'), text(r));
  r = await call('hw_review', {source: hwt}); t('hw_review', !r.isError && JSON.parse(text(r)).command === 'review', text(r));
  r = await call('hw_export', {source: hwt, opt: 'cse'}); t('hw_export 임시 출력', !r.isError && JSON.parse(text(r)).ok, text(r));
  r = await call('hw_verify', {source: hwt}); t('hw_verify', !r.isError && JSON.parse(text(r)).ok, text(r));
  r = await call('hw_build', {source: hwt}); t('hw_build', !r.isError && JSON.parse(text(r)).ok, text(r));
  // 서브 옵션(기본 꺼짐): hold_last, trace_why
  r = await call('hw_run', {source: hwt, inputs: [[1], [0]], ticks: 5}); t('hold_last 끄면 틱 모자람 오류', r.isError === true, text(r));
  r = await call('hw_run', {source: hwt, inputs: [[1], [0]], ticks: 5, hold_last: true}); j = JSON.parse(text(r));
  t('hold_last 켜면 마지막 입력 되풀이', !r.isError && j.tickCount === 5 && JSON.stringify(j.ticks[4].input) === '[0]' && /hold-last/.test(j.inputSource), text(r).slice(0, 200));
  r = await call('hw_run', {source: hwt, inputs: [[1], [0]], ticks: '4', hold_last: 'true'}); t('hold_last 글자열 불', !r.isError && JSON.parse(text(r)).tickCount === 4, text(r));
  r = await call('hw_run', {source: hwt}); t('trace_why 끄면 why 없음', !r.isError && !text(r).includes('"why"'), text(r).slice(0, 200));
  r = await call('hw_run', {source: hwt, trace_why: true}); j = JSON.parse(text(r));
  t('trace_why 켜면 why', !r.isError && j.ticks.every(x => x.why && x.why['현재 켜짐'] && x.why['현재 켜짐'].chain.length >= 1), text(r).slice(0, 200));
  const off = JSON.parse(text(await call('hw_run', {source: hwt})));
  t('trace_why 켜도 출력 불변', JSON.stringify(off.ticks.map(x => [x.outputs, x.memory, x.bits])) === JSON.stringify(j.ticks.map(x => [x.outputs, x.memory, x.bits])));
  r = await call('hw_build', {source: hwt, inputs: [[1]], ticks: 3, hold_last: true}); t('hw_build hold_last', !r.isError && JSON.parse(text(r)).ok, text(r).slice(0, 200));
  r = await call('hw_check', {source: '정하기 x = 수(1)\n기억묶음(q, 개수=2, 최소=0, 최대=3, 정수=참)\n묶음다음(q, 0, 0)\n출력 "o" = q[1]\n'}); t('기억묶음 hw_check', !r.isError && JSON.parse(text(r)).stats.memoryCells === 2, text(r).slice(0, 200));
  r = await call('recipes_list', {}); j = JSON.parse(text(r));
  t('recipes_list', !r.isError && j.ok && j.count >= 6 && j.items.every(x => x.name && x.check), text(r).slice(0, 200));
  r = await call('recipe_get', {name: j.items[0].name}); const rg = JSON.parse(text(r));
  t('recipe_get 파일 내용', !r.isError && rg.files['README.md'] && rg.files['check.js'] && rg.files['ref.js'], text(r).slice(0, 200));
  r = await call('recipe_get', {name: '없는기술'}); t('recipe_get 모르는 이름', r.isError && /모르는 기술/.test(text(r)), text(r));
  r = await call('없는도구', {}); t('모르는 도구', r.isError);
  child.stdin.end();
  const left = fs.readdirSync(require('node:os').tmpdir()).filter(f => f.startsWith('hw_mcp_'));
  t('임시 폴더 지움', left.length === 0, left.join(','));
  console.log(`hw_mcp_check ${pass === total ? '통과' : '실패'} ${pass}/${total}`);
  process.exit(pass === total ? 0 : 1);
})().catch(e => { console.error(e); child.kill(); process.exit(1); });
