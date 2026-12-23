// 반복형 미로 회로를 브라우저 실행기(createRunner)로 여러 틱 돌리고 틱별 출력을 그대로 찍는다.
// 사용법: node tools/size_iter_check.js <입력 json>  (입력: {circuit, rows: [[보드...], ...], maxticks})
const H = require(process.env.HWCORE || './web/hwcore.js');
const fs = require('fs');
const arg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const program = H.compile(arg.circuit);
const runner = await H.createRunner(program);
const per = [];
for (const row of arg.rows) {
  runner.reset();
  const out = [];
  for (let t = 0; t < arg.maxticks; t++) {
    const step = runner.step(row);
    const o = Object.values(step.outputs).map((v) => Math.fround(v));
    out.push(o);
    if (o[0] !== 0) break;
  }
  per.push(out);
}
process.stdout.write(JSON.stringify({ per }) + '\n');
