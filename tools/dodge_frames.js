#!/usr/bin/env node
'use strict';
// shoot_dodge 위협 밀도 실험용 원천 변환기(2026-12-21). 기존 판단 경로와 별도다.
// 출력 폴더(새로 만듦): frames.bin(틱마다 64x64 바이트, 행 우선), starts.txt(판 시작 틱), meta.json(출처·있는 정보·없는 정보·제외한 정보)
// 원천 값: 0 빈칸, 1 탄환, 2 포탄. 틱 t 의 칸은 그 틱의 관측만으로 정한다(미래 관측·정답 행동·숨은 정보를 읽지 않음).
//
//  node tools/dodge_frames.js masks <masks.bin> <starts.txt> <처음 틱> <틱 수> <새 출력 폴더>
//     저장된 실제 관측: 손규칙 화면 읽기(perceive.separate)가 공개 화면에서 뽑은 탄 화소 지도 [T,64,64] uint8.
//     적탄과 내 탄을 가르지 않으므로 1(탄환, 미구분)만 나온다. 포탄 정보는 없다.
//  node tools/dodge_frames.js scene <장면.jsonl> <새 출력 폴더> [--label 이름]
//     장면 한 줄 = 한 틱: {"start": 참/거짓(선택), "bullets": [[x, y], ...], "shells": [[x, y], ...]}
//     x, y 는 화면 화소 좌표(왼쪽 위 0, 오른쪽·아래 양수). 같은 칸에 둘 다 있으면 포탄(2)이 이긴다. 화면 밖은 버리고 센다.
//     그 밖의 열쇠(행동, 다음 관측, 정답 등)는 읽지 않고 meta.excluded 에 이름과 줄 수만 남긴다.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const W = 64, H = 64;
const USED = new Set(['start', 'bullets', 'shells']);

function newDir(d) {
  fs.mkdirSync(path.dirname(path.resolve(d)), {recursive: true});
  try { fs.mkdirSync(d, {mode: 0o700}); } catch (e) {
    if (e.code === 'EEXIST') throw usage('이미 존재하는 출력 경로입니다. 새 경로를 지정하세요: ' + d);
    throw e;
  }
}
function usage(m) { const e = new Error(m); e.usage = true; return e; }
const sha = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

function fromMasks(file, startsFile, from, count) {
  const all = fs.readFileSync(file);
  if (all.length % (W * H)) throw usage(`masks 크기 ${all.length} 가 64x64 의 배수가 아닙니다`);
  const T = all.length / (W * H);
  if (!(Number.isInteger(from) && Number.isInteger(count) && from >= 0 && count >= 1 && from + count <= T)) throw usage(`틱 구간 ${from}..${from + count} 이 0..${T} 밖입니다`);
  const tokens = fs.readFileSync(startsFile, 'utf8').split(/\s+/).filter(Boolean);
  const st = tokens.map((token, i) => {
    const v = Number(token);
    if (!/^[0-9]+$/.test(token) || !Number.isSafeInteger(v) || v >= T)
      throw usage('판 시작 번호 ' + (i + 1) + '번 항목은 0 이상 ' + T + ' 미만의 정수여야 합니다');
    return v;
  });
  const out = Buffer.alloc(count * W * H);
  let px = 0, busy = 0;
  for (let t = 0; t < count; t++) {
    let any = false;
    for (let i = 0; i < W * H; i++) {
      const v = all[(from + t) * W * H + i];
      if (v > 1) throw usage('틱 ' + (from + t) + ' 화소 ' + i + '의 마스크 값은 0 또는 1이어야 합니다');
      out[t * W * H + i] = v;
      px += v;
      any = any || v > 0;
    }
    if (any) busy++;
  }
  const starts = [...new Set([0, ...st.filter(s => s > from && s < from + count).map(s => s - from)])].sort((a, b) => a - b);
  return {frames: out, starts, meta: {
    kind: '저장 실제 관측', source: path.resolve(file), source_sha256: sha(all), starts_source: path.resolve(startsFile),
    range: {from, count, of: T}, cut_mid_episode: !st.includes(from),
    values: {0: '빈칸', 1: '탄 화소(적탄과 내 탄 미구분)'},
    present: ['공개 화면에서 뽑은 탄 화소 위치(틱마다)', '판 시작 틱'],
    missing: ['탄환·포탄 종류 구분(값 2 없음)', '적탄과 내 탄 구분', '기체 위치·속도', '적 위치', '행동 기록'],
    excluded: [], note: '구간 첫 틱은 회로 상태를 0 으로 두는 판 시작으로 본다' + (st.includes(from) ? '(실제 판 시작과 같음)' : '(실제로는 판 중간이라 직전 틱 값이 잘림)'),
    pixels: px, busy_ticks: busy,
  }};
}

function fromScene(file, label) {
  const source = fs.readFileSync(file);
  const lines = source.toString('utf8').split('\n').filter(l => l.trim());
  if (!lines.length) throw usage('장면이 한 개 이상 필요합니다');
  const out = Buffer.alloc(lines.length * W * H);
  const starts = [], excluded = Object.create(null);
  let dropped = 0, bullets = 0, shells = 0;
  lines.forEach((l, t) => {
    let o; try { o = JSON.parse(l); } catch (e) { throw usage(`${file}:${t + 1} JSON 이 아닙니다`); }
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw usage(`${file}:${t + 1} 한 줄은 객체여야 합니다`);
    for (const k of Object.keys(o)) if (!USED.has(k)) excluded[k] = (excluded[k] || 0) + 1;
    if (o.start !== undefined && typeof o.start !== 'boolean') throw usage('장면 ' + (t + 1) + '의 start는 참 또는 거짓이어야 합니다');
    if (t === 0 || o.start === true) starts.push(t);
    for (const [key, val] of [['bullets', 1], ['shells', 2]]) {
      const list = o[key] === undefined ? [] : o[key];
      if (!Array.isArray(list)) throw usage(`${file}:${t + 1} ${key} 는 [[x, y], ...] 목록이어야 합니다`);
      for (const p of list) {
        if (!Array.isArray(p) || p.length < 2 || !p.slice(0, 2).every(Number.isFinite)) throw usage(`${file}:${t + 1} ${key} 좌표 ${JSON.stringify(p)} 가 숫자 쌍이 아닙니다`);
        const x = Math.floor(p[0]), y = Math.floor(p[1]);
        if (x < 0 || y < 0 || x >= W || y >= H) { dropped++; continue; }
        const i = t * W * H + y * W + x;
        if (val > out[i]) out[i] = val;
        if (val === 1) bullets++; else shells++;
      }
    }
  });
  return {frames: out, starts, meta: {
    kind: '장면 목록', label: label || '이름 없음', source: path.resolve(file), source_sha256: sha(source),
    range: {from: 0, count: lines.length, of: lines.length},
    values: {0: '빈칸', 1: '탄환', 2: '포탄'},
    present: ['틱마다 탄환·포탄 위치', '판 시작 틱'], missing: [],
    excluded: Object.entries(excluded).map(([k, n]) => ({key: k, lines: n, why: '탄 위치가 아닌 값(행동·미래 관측·정답·숨은 정보 등)은 읽지 않음'})),
    dropped_outside: dropped, bullets, shells,
  }};
}

function main(argv) {
  const [mode, ...a] = argv;
  let r, dir;
  if (mode === 'masks') {
    if (a.length !== 5) throw usage('masks <masks.bin> <starts.txt> <처음 틱> <틱 수> <새 출력 폴더>');
    dir = a[4]; r = fromMasks(a[0], a[1], Number(a[2]), Number(a[3]));
  } else if (mode === 'scene') {
    const li = a.indexOf('--label'); let label;
    if (li >= 0) { label = a[li + 1]; a.splice(li, 2); }
    if (a.length !== 2) throw usage('scene <장면.jsonl> <새 출력 폴더> [--label 이름]');
    dir = a[1]; r = fromScene(a[0], label);
  } else throw usage('사용법: dodge_frames.js masks ... | scene ...');
  newDir(dir);
  fs.writeFileSync(path.join(dir, 'frames.bin'), r.frames);
  fs.writeFileSync(path.join(dir, 'starts.txt'), r.starts.join(' ') + '\n');
  const meta = {format: 'dodge-frames/1', w: W, h: H, ticks: r.frames.length / (W * H), starts: r.starts, frames_sha256: sha(r.frames), ...r.meta};
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  return {ok: true, dir: path.resolve(dir), ...meta};
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (e) { console.log(JSON.stringify({ok: false, error: e.message})); process.exitCode = e.usage ? 2 : 1; }
}
module.exports = {main};
