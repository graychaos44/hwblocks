#!/usr/bin/env node
'use strict';
// MCP 대조 하네스 최소 예제: hw_mcp.js 를 stdio 로 띄워 hw_run 을 부르고, 회로를 보지 않고 쓴 기준 구현과 매 틱 대조한다.
// 실행: node examples/harness/mcp_harness.js   (어긋남 0 이면 종료 코드 0)
const cp = require('node:child_process'), path = require('node:path'), fs = require('node:fs');
const ROOT = path.join(__dirname, '../..'), child = cp.spawn('node', [path.join(ROOT, 'tools/hw_mcp.js')], {cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit']});
const waiting = new Map(); let buf = '', id = 0;
child.stdout.setEncoding('utf8').on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (waiting.has(m.id)) waiting.get(m.id)(m); } });
const rpc = (method, params) => new Promise(res => { waiting.set(++id, res); child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n'); });
const toggleRef = presses => { let on = 0; return presses.map(p => { const out = {현재: on, 다음: p ? 1 - on : on}; on = out.다음; return out; }); }; // 회로와 무관한 기준
(async () => {
  await rpc('initialize', {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'harness', version: '0'}});
  const presses = [1, 0, 0, 1, 1, 0, 1, 1], source = fs.readFileSync(path.join(ROOT, 'examples/hwt/toggle.hwt'), 'utf8');
  const res = await rpc('tools/call', {name: 'hw_run', arguments: {source, inputs: presses.map(p => [p]), ticks: presses.length}});
  if (res.result.isError) throw new Error(res.result.content[0].text);
  const ticks = JSON.parse(res.result.content[0].text).ticks, want = toggleRef(presses);
  const bad = ticks.filter((t, i) => t.outputs['현재 켜짐'] !== want[i].현재 || t.outputs['다음 켜짐'] !== want[i].다음).length;
  console.log(`mcp_harness: ${ticks.length}틱 대조, 어긋남 ${bad}`);
  child.stdin.end(); process.exit(bad === 0 && ticks.length === presses.length ? 0 : 1);
})().catch(e => { console.error(e.message); child.kill(); process.exit(1); });
