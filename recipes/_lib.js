'use strict';
// 기술 모음 공통 도구: 회로 실행(tools/hw.js run), 결정론 난수, 결과 출력.
// 회로 실행만 맡고 기대 답은 담지 않는다. 기대 답은 각 기술의 ref.js 가 낸다.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const cp = require('node:child_process');

const ROOT = path.join(__dirname, '..');

// 회로 파일을 입력 틱 목록(객체 목록)으로 돌려 hw.js run 의 JSON 결과를 돌려준다.
function runCircuit(file, ticks) {
  const tmp = path.join(os.tmpdir(), `hwrecipe_${process.pid}_${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(tmp, JSON.stringify(ticks));
  try {
    const out = cp.execFileSync(process.execPath,
      [path.join(ROOT, 'tools', 'hw.js'), 'run', file, '--inputs-file', tmp],
      { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
    const res = JSON.parse(out);
    if (!res.ok) throw new Error('회로 실행 실패: ' + out.slice(0, 300));
    if (res.tickCount !== ticks.length) throw new Error(`틱 수 불일치 ${res.tickCount} != ${ticks.length}`);
    return res;
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* 임시 파일 정리 실패는 무시 */ }
  }
}

// 결정론 난수(LCG). 같은 씨앗이면 항상 같은 열.
function makeRng(seed) {
  let x = seed >>> 0;
  return {
    next() { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x; },
    int(n) { return this.next() % n; }, // 0..n-1
  };
}

// 대조 기록기: 같으면 세고, 다르면 처음 몇 건만 보관한다.
function makeTally() {
  return {
    compared: 0, bad: 0, samples: [],
    eq(label, got, want) {
      this.compared++;
      if (got !== want) {
        this.bad++;
        if (this.samples.length < 8) this.samples.push(`${label}: 회로 ${JSON.stringify(got)} 기준 ${JSON.stringify(want)}`);
      }
    },
    same(label, got, want) { this.eq(label, JSON.stringify(got), JSON.stringify(want)); },
  };
}

// 결과를 한 줄로 내고 종료 코드를 정한다(어긋남 0 이고 비교 1건 이상이면 0).
function finish(name, tally, extra) {
  for (const s of tally.samples) console.log('  어긋남 예: ' + s);
  const ok = tally.bad === 0 && tally.compared > 0;
  console.log(`${name}: 비교 ${tally.compared}건 어긋남 ${tally.bad}${extra ? ' (' + extra + ')' : ''} -> ${ok ? '통과' : '실패'}`);
  process.exit(ok ? 0 : 1);
}

// 결함 심기: 회로 글에서 from 을 to 로 바꾼 임시 파일 경로를 돌려준다(from 이 없으면 예외).
function mutate(file, from, to) {
  const src = fs.readFileSync(file, 'utf8');
  if (!src.includes(from)) throw new Error('결함 심을 자리 없음: ' + from);
  const tmp = path.join(os.tmpdir(), `hwmut_${process.pid}_${Math.random().toString(36).slice(2)}${path.extname(file)}`);
  fs.writeFileSync(tmp, src.replace(from, to));
  return tmp;
}

// 결함 사본이 대조에서 잡히는지 본다. compare(파일) 은 어긋남 건수를 돌려주는 함수.
function expectCaught(label, compare, file, from, to) {
  const tmp = mutate(file, from, to);
  let bad;
  try { bad = compare(tmp); } finally { try { fs.unlinkSync(tmp); } catch (e) { /* 무시 */ } }
  console.log(`  결함 심기(${label}): 어긋남 ${bad}건 -> ${bad > 0 ? '잡힘' : '못 잡음'}`);
  if (bad === 0) { console.log(`${label}: 결함을 못 잡는 검사 -> 실패`); process.exit(1); }
}

module.exports = { ROOT, runCircuit, makeRng, makeTally, finish, mutate, expectCaught };
