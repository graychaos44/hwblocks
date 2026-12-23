#!/usr/bin/env node
'use strict';
// 이미 받은 Blockly 배포본으로 네트워크 없이 열 수 있는 편집기 사본을 만든다.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');

function prepare(blockly, out = path.join(root, 'out/offline')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(blockly, 'package.json'), 'utf8'));
  const web = path.join(root, 'web');
  const source = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  const url = source.match(/https:\/\/unpkg\.com\/blockly@([\d.]+)\//);
  if (!url || pkg.name !== 'blockly' || pkg.version !== url[1])
    throw Error('편집기와 같은 Blockly 배포본이 필요합니다. 필요한 판 ' + url?.[1]);
  // Offline assets are local files. Keep cache keys only on the hosted page.
  const html = source.replaceAll(url[0], 'blockly/')
    .replace(/(<(?:script src|link rel="stylesheet" href)="[^"?]+)\?v=[^"]*"/g, '$1"')
    .replace('인터넷 연결과 CDN 접근을 확인하고', '로컬 Blockly 파일을 확인하고');
  const assets = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)].map(m => m[1]);
  const files = assets.map(name => [path.join(name.startsWith('blockly/') ? blockly : web,
    name.replace(/^blockly\//, '')), path.join(out, name)]);
  for (const [src] of files) {
    if (!fs.statSync(src).isFile() || !fs.statSync(src).size) throw Error('스크립트를 읽을 수 없습니다 ' + src);
  }
  const media = path.join(blockly, 'media');
  if (!fs.readdirSync(media).length) throw Error('Blockly media 폴더가 비어 있습니다');
  for (const [src, dest] of files) {
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    fs.copyFileSync(src, dest);
  }
  fs.cpSync(media, path.join(out, 'blockly/media'), {recursive: true});
  const page = path.join(out, 'index.html');
  fs.writeFileSync(page, html);
  return page;
}

if (require.main === module) {
  try {
    if (!process.argv[2]) throw Error('사용법  node tools/prepare_offline.js <Blockly 배포 폴더>');
    console.log('오프라인 편집기', prepare(process.argv[2]));
  } catch (err) {
    console.error('오프라인 편집기 준비 실패', err.message);
    process.exitCode = 1;
  }
}
module.exports = prepare;
