'use strict';
// 알고리즘 카드 부품(library/algo/*)의 기준값. 기준값 = 알고리즘툴 파이썬 카드가 낸 결정(변환기 tools/algo2hwt.py 가 시험 파일에 적음).
// 회로를 부르지 않고 시험 파일의 입력으로 찾는다. 시험 파일에 없는 입력은 모른다(null).
// check_library.js 가 회로 출력과 이 기준값을 비교하므로 "회로 == 파이썬 카드" 가 매번 다시 확인된다.
const fs = require('node:fs'), path = require('node:path');
const cache = new Map();
function table(id) {
  if (!cache.has(id)) {
    const file = path.join(__dirname, '..', 'library', 'algo', id + '.test.json');
    if (!fs.existsSync(file)) { cache.set(id, null); } else {
      const m = new Map();
      for (const p of JSON.parse(fs.readFileSync(file, 'utf8')).pairs) m.set(JSON.stringify(p.input), p.expected[0]);
      cache.set(id, m);
    }
  }
  return cache.get(id);
}
function rule(id, x) {
  const t = table(id);
  if (!t) return null;
  const v = t.get(JSON.stringify(x));
  return v === undefined ? null : v;
}
module.exports = {rule};
