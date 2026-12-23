# 압축 조립 (packedAssembly, 기본 꺼짐) 결과

사용자 요구: "압축 프로그램처럼 평소 조립할 땐 압축된 것으로 하고, 컴파일할 땐 복호화하고 연결해서 무결성 검사까지."
쓰는 법은 [MANUAL.md](MANUAL.md) 압축 조립 절, 규칙 본체는 `web/packlink.js`, 파이썬은 `py/hwblocks_packlink.py`, 검사는 `node tools/check_packed.js [--bench]`.

## 1. 실측: 지금까지는 몸체를 통째로 복사했다
- 편집기에서 라이브러리 블록을 놓으면(`importLibrary`) 부품의 hw_function 몸체 트리 전체가 작업판에 복사되고, 저장 파일(블록 JSON)에도 그대로 들어간다. `.hwt` 의 `사용 id` 도 읽을 때 몸체를 복사해 넣는다(쓸 때만 `사용 id` 한 줄로 접는다).
- `examples/` 의 블록 JSON 저장 파일은 `connect4_blocks.json` 한 개뿐이고, 622,734 바이트 중 라이브러리 몸체 복사가 약 592,000 바이트(95%)다. 나머지 예제는 회로 JSON(몸체 없음)이거나 `.hwt` 다.
- 몸체 복사가 든 파일은 그밖에 `connections/repair/broken/*.json` 23개와 `tools/fixtures/connect4_v6.json` 이 있다(시험 재료라 그대로 둠).

## 2. 숫자 (`node tools/check_packed.js --bench`, 작업판 저장 형식 = 들여쓰기 2칸)

| 항목 | 통째 복사(전) | 참조만(후) |
|---|---:|---:|
| 예제 `connect4_blocks.json` | 622,734 B | 30,691 B |
| 부품 85개를 각각 놓은 작업판 86개 합계 | 9,178,015 B | 210,704 B |
| 가장 큰 3개: `sc_random` | 1,067,316 B | 1,720 B |
| `sc_list_item_number` | 915,406 B | 2,592 B |
| `sc_list_contains` | 850,299 B | 2,609 B |

컴파일 시간(7회 중앙값, 번갈아 잼): 참조 판은 풀기·해시·연결 뒤 검사가 더해져 조금 느리다.

| 대상 | 전 | 후 |
|---|---:|---:|
| `connect4_blocks.json` | 534.7 ms | 649.8 ms |
| `connect4_move` 부품 | 545.5 ms | 648.1 ms |
| `sc_random` | 18.1 ms | 41.5 ms |
| `neighbors8` | 0.6 ms | 1.2 ms |
| 풀기만(connect4, 해시 검사 포함) | - | 2.0 ms |

늘어난 시간 대부분은 연결 뒤 검사(회로를 한 번 더 컴파일해 망 통계를 대조, 회로 해시 계산)다. 풀기와 해시 검사는 2 ms 안팎이다.

## 3. 규칙
- 참조 블록: `{"type":"hw_function","fields":{NAME,PARAMS},"inputs":{},"extraState":{"libraryRef":{"id","hash"}}}`. 이름·매개는 목록에서 읽는다.
- 내용 해시: 부품 `definition` 트리를 키 정렬·공백 없는 JSON 으로 쓴 글의 sha256. 목록 `library/index.json` 항목의 `hash`(그리고 `params`)에 적는다. `store.entryFromItem` 이 계산하므로 `make_library`·`make_scratch_library`·`library_repack` 이 같이 갱신한다. 자바스크립트·파이썬이 85개 모두 같은 값(소수는 자바스크립트 글자 규칙에 맞춰 씀).
- 컴파일(참조가 있을 때만): 풀기(참조된 부품만, 같은 부품은 한 번) -> 해시 셋(풀어낸 트리·참조·목록) 대조, 틀리면 부품 id 와 어느 해시가 어떻게 다른지(부품 파일이 바뀜 / 참조가 틀림 / 목록이 바뀜) 적어 멈춤 -> 예전 컴파일로 연결(`fastAdapters` 와 함께도 됨) -> 연결 뒤 검사(회로 서기, 부품 포트 규격, 블록 포트, 맞춤 연결 목록 = 망 통계, 부름의 입력 수·빈 입력). 회로 해시는 `circuit.packLink.circuitHash` 와 `hw.js check` 의 `packLink` 에 남는다.
- 옵션을 끄면(기본) 참조가 없는 상태라 풀기·검사가 아무것도 안 하고 출력은 바이트 그대로다(`check_options_default.js` 450건 달라짐 0, `hw.js lib` 출력 전후 같음).

## 4. 검사 결과
- (a) 부품 85개(작업판을 참조 판으로 저장 -> 다시 열기), 예제 블록 JSON 1개, 프리셋 8개, 글 회로 149개(사용 줄이 있는 2개는 블록 JSON 저장·글로 되쓰기까지): 컴파일 회로가 통째 복사 판과 바이트까지 같고 회로 해시 같음. `fastAdapters` 와 함께도 같음.
- (b) 심은 결함 5건 전부 오류로 멈춤(조용히 진행 0): 1 부품 파일 한 글자 바꿈(일반 부품 `in_range`, 압축 부품 `connect4_move` 둘 다), 2 참조 해시 틀림, 3 목록 해시 틀림, 4 없는 부품 id, 5 끊긴 `$ref`. 파이썬 `resolve` 도 2번을 같은 오류로 잡고, 명령줄은 종료 코드 1·오류 종류 `무결성`. 정상 대조(결함 없는 사본 폴더)는 통과.
- (c) 순수 자바스크립트 sha256 = node crypto, 파이썬 해시 = 목록 해시(85개).

## 5. 못 한 것·한계
- 브라우저 화면(체크 `압축 조립`, 참조 블록 표시)은 이 환경에 Blockly(CDN)가 없어 실제 브라우저에서 돌려 보지 못했다. 같은 컴파일 경로(`HWBlocks.compileState`/`toCircuit`)와 해석기는 node 로 시험했고, 페이지 사본 동기화(`sync_catalogs --check`)는 통과.
- 참조 판의 `sourceMap`·오류 블록 위치는 푼 뒤 블록판 기준이다.
- `.hwt` 의 `사용` 줄에는 해시를 쓰지 않는다(읽을 때 목록 해시를 쓰므로 목록·부품 파일 일치만 검사).
- 컴파일이 참조 판에서 10~20% 느리다(위 표, 대부분 연결 뒤 검사).
