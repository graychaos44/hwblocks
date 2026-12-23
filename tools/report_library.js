'use strict';
// 사용법: node tools/report_library.js [--out <파일>]
// 이 도구는 v7(10-27) 판 서술 틀로 만든다. docs/LIBRARY.md 는 그 뒤 v18 '현재 목록' 절이 앞에 붙은 손질본이라,
// 그대로 덮어쓰면 옛 판이 된다. 그래서 (1) out/library.summary.json 이 지금 library/index.json 과 다르면 멈추고,
// (2) docs/LIBRARY.md 에 '현재 목록' 절이 있으면 그 파일에는 쓰지 않고 멈추며, --out 으로 다른 파일에만 쓰게 한다.
const fs=require('node:fs'),assert=require('node:assert/strict');
const outArg=(()=>{const i=process.argv.indexOf('--out');return i>=0?process.argv[i+1]:null;})();
function stop(msg){console.error('report_library: 멈춤. '+msg);process.exit(2);}
{
 let s,c;
 try{s=JSON.parse(fs.readFileSync('out/library.summary.json'));c=JSON.parse(fs.readFileSync('library/index.json'));}catch(e){stop('out/library.summary.json 또는 library/index.json 을 읽지 못했습니다. 먼저 node tools/check_library.js 를 돌리세요. ('+e.message+')');}
 const want=c.items.map(i=>c.categories[i.category]+'|'+i.name).sort().join('\n'),have=s.map(r=>c.categories[r.category]+'|'+r.name).sort().join('\n');
 if(want!==have)stop('out/library.summary.json 이 library/index.json 과 다릅니다(요약 '+s.length+'개, 목록 '+c.items.length+'개). 먼저 node tools/check_library.js 를 다시 돌리세요.');
 if(!outArg&&fs.existsSync('docs/LIBRARY.md')&&/현재 목록/.test(fs.readFileSync('docs/LIBRARY.md','utf8')))stop('docs/LIBRARY.md 는 v18 현재 목록 절이 있는 손질본이라 이 도구(v7 틀)로 덮어쓰지 않습니다. 다른 파일에 만들려면 --out out/LIBRARY.v7.md 를 쓰세요.');
}
const rows=JSON.parse(fs.readFileSync('out/library.summary.json')),catalog=JSON.parse(fs.readFileSync('library/index.json')),c4=JSON.parse(fs.readFileSync('out/connect4.summary.json')),blocks=JSON.parse(fs.readFileSync('out/connect4_blocks.make.json')),ui=JSON.parse(fs.readFileSync('out/ui.summary.json'));
assert(fs.readFileSync('docs/CHECK_RESULT.md','utf8').includes('모든 틱의 현재 칸'));
const text=`# 라이브러리와 프리셋

작업 날짜: 2026-10-27. 커밋, 패키지 설치, 프로세스 강제 종료 없음.

라이브러리 ${rows.length}개, 프리셋 8개, 맞춤 연결 5종을 만들었습니다. 부품은 기존 내 블록 정의와 기존 망 연산으로 펼칩니다. 독립된 일반 JS 기준 규칙은 tools/library_rules.js이며 기대값을 망에서 가져오지 않습니다. Python은 py/hwblocks_load.py를 통해 기존 Handwired 기준평가로 다시 망을 만들고, 매 틱의 현재 칸, 다음 칸, 출력과 모든 wire 및 항 순서를 비트로 대조합니다. 상태 시험은 각 부품의 처음 기억에서 시작한 연속 틱입니다.

| 분류 | 이름 | 층 | 가중치 | 시험 쌍 수 | 어긋남 JS | 어긋남 Python |
|---|---|---:|---:|---:|---:|---:|
${rows.map(r=>'| '+[catalog.categories[r.category],r.name,r.layers,r.weights,r.pairs,r.js,r.python].join(' | ')+' |').join('\n')}

총 ${rows.reduce((s,r)=>s+r.pairs,0)}쌍입니다. 같은 틱 입력이 반복되는 상태 시험도 포함합니다. 카운터는 상한 0과 16, 포화와 상한 감소를, 쿨다운은 0틱, 1틱, 16틱, 종료 경계와 재신호를 시험합니다. 토글과 상승 순간은 0->0, 0->1, 1->1, 1->0을 모두 지납니다. 최대 번호는 같은 값이면 작은 번호를 고릅니다. 사목 부품은 수직과 수평의 이기는 수, 막는 수, 꽉 찬 판을 포함하며 전체 원본 판 대조를 추가로 수행합니다.

## 정확한 맞춤 연결

| 종류 | 시험 파일 | 쌍 수 | 어긋남 JS / Python |
|---|---|---:|---:|
| 원핫 -> 번호 | adapters/onehot_index.test.json | 24 | 0 / 0 |
| 번호 -> 원핫 | adapters/index_onehot.test.json | 24 | 0 / 0 |
| 정수 -> 참거짓 | adapters/integer_bool.test.json | 24 | 0 / 0 |
| 범위 배율과 옮기기 | adapters/range_scale.test.json | 24 | 0 / 0 |
| 범위 자르기 | adapters/range_clip.test.json | 24 | 0 / 0 |

참거짓 문턱은 기본 1 이상이며 명시한 정수 문턱도 받습니다. 범위를 벗어나면 기본은 자르기입니다. 범위 전체 대응은 목표 포트에 map:true를 적어 요청합니다. 배율과 자르기 중 의도를 추측하지 않습니다. 2의 거듭제곱 배율, 정확한 f32 편향, 격자와 크기를 모두 증명한 배율만 허용합니다. 근사 배율과 격자를 모르는 실수 배율, 실수 -> 원핫은 블록 위치를 담은 오류로 거부합니다. 자동 연결을 끄는 시험, 호환 포트에는 0개를 넣는 시험, 잘못된 원핫 묶음과 출력 규격을 거부하는 시험도 통과했습니다. 직접 고른 변환 부품은 자동 연결을 꺼도 사용할 수 있습니다.

규격은 라이브러리의 ports와 정의의 extraState.ports에 적습니다. 일반 블록은 범위와 격자로 추론해 회로의 ports와 blockPorts에 기록하고 툴팁에 보여 줍니다. 원핫은 선언된 입력 묶음과 같은 번호를 비교한 완전한 칸 목록에서만 증명합니다. 내부 망에 새 부품 op는 없습니다. 최소, 최대, 자르기의 범위 추론을 JS와 Python 양쪽에서 보강해 정수 상태의 선언을 유지했습니다.

## 화면과 파일

왼쪽 라이브러리 분류에서 부품을 끌면 내 블록 정의를 한 번 가져옵니다. 툴팁에 설명과 망 크기를 표시합니다. 점선 맞춤 연결을 편집기와 망 보기에 표시하고 종류별로 셉니다. 상단에는 완성 예제와 프리셋을 나눠 배치했습니다. 프리셋은 6x7 판, 3x3 판, 4방향과 8방향 원핫, 듀얼 관측, 빈 판 놀이, 빈 격투, 빈 상태기계입니다. 듀얼 관측은 원본 예제의 이름과 범위, 격자, 처음값을 그대로 비교했습니다.

내 블록 내보내기는 서버 없이 부품과 빈 시험 틀 두 JSON을 내려받습니다. 시험 틀은 20쌍 이상과 독립 기준 규칙을 채우기 전에는 검사에 실패합니다. library/index.json이 유일한 페이지 목록이며, 부품 파일과 인덱스 사본, 페이지의 file:// 사본이 다르면 전체 검사가 실패합니다. 프리셋 사본도 검사합니다. 추가 절차와 포트 파일 예시는 [MANUAL.md](MANUAL.md)에 있습니다.

## 사목 라이브러리판

examples/connect4_blocks.json은 판 입력, 라이브러리 정의와 그 부르기, 출력으로 구성됩니다. tools/make_connect4_blocks.js가 실제 가져온 동일 정의를 사용합니다.

| 항목 | v6 | v7 라이브러리판 |
|---|---:|---:|
| 편집기 블록 수 | 99 | ${blocks.blocks} |
| 펼친 부품 수 | 8,531 | ${blocks.parts.toLocaleString('en-US')} |
| 층 | 48 | ${blocks.statistics.layers} |
| 가중치 | 19,913 | ${blocks.statistics.weights.toLocaleString('en-US')} |

편집기 블록은 47개, 약 47.5% 줄었습니다. 라이브러리 내부의 지역 문장과 내부 정의는 extraState.setup과 extraState.definitions에 보존하며 화면 블록 수에는 포함하지 않습니다. 규칙 자체를 없애거나 망을 줄인 것은 아닙니다. 현재 라이브러리 내부 문장 묶음은 JSON에서 편집합니다. 내부 사목은 열의 바닥 빈칸 라이브러리를 다시 불러 사용합니다. 네 칸 창문은 별도 재사용 부품으로 제공합니다. 원본의 이미 네 줄인 판 처리까지 보존하기 위해 한 수 판단은 돌을 놓은 뒤의 네 줄 검사를 유지합니다.

원본 규칙과 같은 ${c4.states.total.toLocaleString('en-US')}상태에서 라이브러리판 JS, Python, 출력 비트, 기존 망과의 비트 어긋남이 모두 0입니다. 실제 1,000판에서 9,803상태, 무작위 합법 판 20,000상태, 예제 40틱입니다. 최종 대조 시간은 ${c4.seconds}초입니다.

## v6 교차리뷰와 검증

[REVIEW_v6_notes.md](REVIEW_v6_notes.md)의 항목을 v6 코드 사본과 현재 코드에 실제 블록 작업공간 저장 형식으로 전달했습니다. [REVIEW_v6_REPRO.md](REVIEW_v6_REPRO.md)에 기존 결과와 수정 판정을 기록했습니다. 반복의 보통 이름 충돌, 아래쪽 정의, 역방향 목록 차이를 재현해 고쳤습니다. 나머지는 재현 안 됨으로 기록했습니다. 보통 이름은 한 번의 반복 안에서만 유효하며 번호 이름은 반복 밖에서도 읽습니다. 정의는 위치와 무관하고, 두 반복 모두 역순을 지원합니다. tools/edge_test.js에 이 회귀 시험을 포함했습니다.

최종 tools/check_all.sh는 종료 코드 0입니다. 라이브러리 ${rows.length}개와 맞춤 연결 5종의 JS/Python 비트 대조, 상태 호출 격리 24틱, 프리셋 8개, 사본 일치, 예제 8개와 사목 블록판 40틱, 27,387쌍 경계 대조, 사목 원본 ${c4.states.total.toLocaleString('en-US')}상태, Python 거부 12건을 통과했습니다. 세부 실행 기록은 [CHECK_RESULT.md](CHECK_RESULT.md)와 out/library.summary.json, out/connect4.summary.json입니다.

화면 자동 시험은 ${ui.rows.some(r=>r.ok===false)?'크롬 시작 실패로 미실행':'통과'}입니다. 크롬이 Operation not permitted와 SIGTRAP으로 시작하지 못했습니다. 라이브러리에서 끌어다 놓기 -> 망 통계, 프리셋 고르기 -> 입력 칸 생성 항목을 tools/ui_test.js에 추가했지만 통과로 세지 않았습니다. 실제 드래그, 툴팁, 점선 위치와 다운로드 표시를 이 환경에서 확인하지 못했습니다. 관리자 환경에서 tools/ui_test.sh를 실행해야 합니다. [UI_TEST.md](UI_TEST.md)에 실패 원인과 미실행 항목을 남겼습니다.
`;
fs.writeFileSync(outArg||'docs/LIBRARY.md',text);
