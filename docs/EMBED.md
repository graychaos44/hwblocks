# 다른 프로그램에 회로 붙이기 (2026-12-08, 이슈 #2 3-3)

상위 프로젝트 제어 루프처럼 매 틱 숫자를 넣고 빼는 쪽에서, JSON 해석 없이 회로를 직접 돌리는 법이다.

## 실행 방법

| 쓰는 곳 | 길 | 입력 | 비고 |
|---|---|---|---|
| Rust | `hwcore::Circuit::from_file`/`from_bytes` (.hwc) + `Runner` | `&[Option<f32>]` | 틱 안에서 메모리를 새로 잡지 않음 |
| Rust (JSON 회로를 바로) | `hwcore::compile` + `ProgramRunner` | `advance_f32(&[f32])` | `enable_incr()` 로 바뀐 칸만 다시 계산 |
| JS / 브라우저 | `web/hwcore.js` 또는 `web/hwcore.wasm` | 배열 | 2,266개 회로에서 Rust 와 비트 동일(`tools/rust_wasm_check.js`) |
| C | [hwcore.h](../include/hwcore.h)와 `hwcore_c` 공유 라이브러리 | `float` 배열 | `c-api`를 켜고 별도 빌드 |

## C에서 호출하기

C 호출 기능은 기본으로 꺼져 있습니다. `hwcore`의 `#![forbid(unsafe_code)]`는 그대로 유지하고 C 포인터를 다루는 부분만 별도 공유 라이브러리로 만듭니다. 저장소 맨 위에서 다음 명령으로 [C 예제](../rust/hwcore/examples/embed.c)를 실행합니다. 리눅스의 기본 빌드 경로를 기준으로 합니다.

```bash
mkdir -p out
cargo build --offline -j 2 --release --manifest-path rust/hwcore/Cargo.toml --bin hwrun
cargo build --offline -j 2 --release --manifest-path rust/hwcore/Cargo.toml --features c-api --example hwcore_c
lib="$PWD/rust/hwcore/target/release/examples"
cc -std=c11 -Iinclude rust/hwcore/examples/embed.c -L"$lib" -lhwcore_c -Wl,-rpath,"$lib" -o out/embed_c
rust/hwcore/target/release/hwrun --circuit examples/toggle.json --export out/toggle.hwc > /dev/null
printf '1\n0\n1\n' | out/embed_c out/toggle.hwc
```

한 줄에 틱 번호와 현재 켜짐, 다음 켜짐의 32비트 값이 나옵니다.

```text
1 0x00000000 0x3f800000
2 0x3f800000 0x3f800000
3 0x3f800000 0x00000000
```

### 호출 순서와 소유권

1. `hwcore_open(path)`은 널 문자로 끝나는 UTF-8 경로를 호출 중에만 읽습니다. 실패하면 `NULL`입니다. 성공하면 호출자가 핸들을 맡습니다. 각 핸들은 별도의 회로와 기억을 가지며 같은 핸들을 동시에 쓰면 안 됩니다.
2. `hwcore_counts(h, &ni, &no)`로 서로 다른 `size_t` 변수 두 개에 개수를 받습니다. 호출자가 32비트 `float` 배열 두 개를 준비하고 해제합니다. 배열은 호출 중에만 빌려주며 개수는 각각 정확히 맞아야 합니다. 해당 개수가 0일 때만 배열에 `NULL`을 쓸 수 있습니다.
3. `hwcore_set_inputs(h, input, ni)`는 회로의 입력 칸 순서로 유한한 수를 복사합니다. 배열은 즉시 다시 써도 됩니다. 여러 번 넣으면 마지막으로 성공한 배열을 씁니다. 생략하면 회로가 저장한 값으로 진행합니다.
4. `hwcore_tick(h)`은 입력 범위와 비트 조건을 검사하고 한 틱 진행합니다. 성공하면 1부터 시작하는 틱 번호, 실패하면 0입니다. 일반 실행 오류가 나면 기억과 틱 번호, 직전 성공 출력은 유지합니다. 준비한 입력은 성공과 실패 모두 비웁니다.
5. `hwcore_read_outputs(h, output, no)`는 마지막 성공 틱의 값을 회로의 출력 순서로 복사합니다. 첫 성공 전에는 오류입니다. 호출자 배열에 복사한 값은 다음 틱이나 닫기 이후에도 남습니다.
6. `hwcore_close(h)`로 핸들을 한 번만 닫습니다. `NULL`은 무시합니다. 핸들에 직접 `free`를 쓰거나 닫은 뒤 다시 넘기면 안 됩니다.

`int`를 돌려주는 함수는 성공하면 0, 실패하면 -1입니다. 실패하면 닫기 등 다른 호출 전에 `hwcore_last_error()`로 원인을 읽으세요. 열기 실패에도 쓸 수 있습니다. UTF-8 오류 문자열은 러스트 소유입니다. 수정하거나 해제하지 마세요. 같은 스레드에서 이 조회를 제외한 다음 `hwcore_` 함수 호출 또는 스레드 종료 전까지 유효합니다. 오래 쓸 문구는 복사하세요. 처음과 성공 직후에는 빈 문자열입니다.

러스트 패닉은 호출 경계에서 잡아 오류로 돌려줍니다. 패닉이 보고되면 해당 핸들을 닫고 새로 여세요. 이 빌드는 `panic=unwind`가 필요합니다. 잘못된 주소나 실제 크기보다 큰 길이를 넘기는 등 호출자가 메모리 규칙을 어긴 경우는 보호할 수 없습니다.

`python3 tools/check_c_api.py`로 C 예제를 빌드하고 8개 회로의 틱 번호와 모든 출력 비트를 `hwrun`과 대조합니다. 오류와 패닉 처리는 `cargo test --offline -j 2 --manifest-path rust/hwcore/Cargo.toml --features c-api --example hwcore_c`로 검사합니다.

## Rust 최소 루프

`rust/hwcore/examples/embed.rs` 가 전부다. 핵심만:

1. `Circuit::from_file("out/counter.hwc")` -> `Runner::new(&circuit)`
2. 입력 버퍼 `vec![None; r.input_count()]` 를 한 번만 만든다. `None` = 기억 칸 값 유지, `Some(x)` = 이번 틱 값
3. 매 틱 `r.advance(&input)?` -> `r.output(i)` 로 고정 출력 버퍼에 복사
4. 범위 밖 입력·0/1 아닌 비트는 `HwError::Run` 으로 돌아온다(멈추지 않음). `r.reset()` 으로 처음 상태

```
cargo run --release --offline --manifest-path rust/hwcore/Cargo.toml --example embed -- out/counter.hwc 100000
```

## 웹어셈블리에서 숫자 배열로 실행하기

저장소 맨 위에서 아래 예제를 실행합니다. 프로그램을 한 번만 만들고 입력 칸 수에 맞는 숫자 배열을 재사용하면 `advance`가 매 틱 숫자를 f64 버퍼에 복사해 전달합니다. 이름으로 보낸 입력은 JSON을 거칩니다. `bits()`는 현재 칸·다음 칸·출력의 f32 비트 사본을 만듭니다.

```bash
node - <<'JS'
const wasm = require('./web/hwcore_wasm.js');
wasm.load().then(core => {
  const program = core.compile(require('node:fs').readFileSync('examples/toggle.json', 'utf8'));
  const runner = core.createRunner(program);
  const input = [0];
  try {
    for (const press of [1, 0, 1]) {
      input[0] = press;
      runner.advance(input);
      console.log(runner.tick, Array.from(runner.bits().outputs, core.hexBits));
    }
  } finally {
    runner.free();
    program.free();
  }
});
JS
```

## 틱당 지연 (실측)

조건: CPU 한 코어, 릴리스 빌드, 10만 틱, `examples/embed.rs`, 2026-12-08.

| 회로 | 입력·출력 | 가운데 | 99% | 99.9% | 최대 |
|---|---|---|---|---|---|
| counter | 1 · 6 | 122 ns | 138 ns | 140 ns | 10 us |
| connect4 (8,282 가중치) | 42 · 1 | 20.0 us | 21.7 us | 29.6 us | 526 us |

- 최대값은 운영체제 끼어들기라 매번 다르다. 실시간 상한을 잡을 때는 99.9% 를 보고, 코어를 고정한다.
- 회로가 크면 시간도 가중치 수에 거의 비례한다. 반사 쪽은 작은 회로 여러 개로 쪼개는 편이 낫다(이슈 #2 3-2).

## 공유 LCG: 호스트와 대조 하네스가 같은 입력열을 만들기 (2026-12-10)

회로를 붙인 호스트(러스트·C·파이썬)와 대조 하네스(`recipes/_lib.js` 의 `makeRng`, 이 저장소 검사들)가 **같은 씨앗·같은 식**으로 입력을 만들면, 입력 파일을 주고받지 않고도 틱마다 같은 입력을 넣고 같은 출력을 기대할 수 있다. 식은 하나다.

```
x[n+1] = (x[n] * 1664525 + 1013904223) mod 2^32      (32비트 부호 없는 정수, 넘침은 잘라 버림)
입력 비트 = x >> 31        (상위 비트. 하위 비트는 주기가 짧아 쓰지 않는다)
```

세 언어에서 씨앗 `20261209` 로 첫 값 5개는 모두 `2219606756 951873779 985432502 4269149597 2251240024` 이고, 처음 64틱의 입력 비트 합은 30 이다.

- JS: `node examples/embed_lcg/lcg.js [씨앗] [틱 수]` — 토글 회로(`examples/toggle.json`)를 이 입력으로 돌려 출력을 낸다.
- 파이썬: `python3 examples/embed_lcg/lcg.py [씨앗] [틱 수]` — 회로 없이 기준 식으로 같은 출력열을 낸다(표준 라이브러리만). 두 프로그램의 출력은 **글자 하나까지 같아야** 한다.
- 러스트(호스트 쪽, `embed.rs` 의 입력을 이것으로 바꿀 때):

```rust
let mut x: u32 = 20261209;               // 씨앗
let mut next = || { x = x.wrapping_mul(1664525).wrapping_add(1013904223); x };
let bit = (next() >> 31) as f32;         // 입력 칸에 Some(bit)
```

곱셈에서 넘침을 잘라 버리는 것이 핵심이다(러스트 `wrapping_mul`, JS `Math.imul` + `>>> 0`, 파이썬 `& 0xFFFFFFFF`). JS 에서 `*` 를 그냥 쓰면 2^53 을 넘어 값이 달라진다. 검사: `node tools/upgrade_1210_check.js 5`(JS·파이썬 출력 일치, 이 절의 첫 값 5개 대조). 러스트 조각은 같은 값을 `rustc` 로 따로 돌려 확인했다.

