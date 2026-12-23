'use strict';
const fs = require('node:fs');
const path = require('node:path');

// 사용자가 고른 기존 폴더에 시험 파일을 쓰거나 그 안의 자료를 지우지 않는다.
module.exports = function newResultDir(requested, fallback) {
  const dir = path.resolve(requested || fallback);
  fs.mkdirSync(path.dirname(dir), {recursive: true});
  try {
    fs.mkdirSync(dir, {mode: 0o700});
    return dir;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    if (requested) throw new Error('이미 존재하는 결과 경로입니다. 새 경로를 지정하세요. ' + dir);
    return fs.mkdtempSync(dir + '-');
  }
};
