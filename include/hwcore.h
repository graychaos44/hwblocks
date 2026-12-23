#ifndef HWCORE_H
#define HWCORE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* 회로와 실행 상태는 러스트가 관리한다. 한 핸들을 동시에 호출하지 않는다.
   int 반환값은 성공 0, 실패 -1이다. 실패 이유는 hwcore_last_error()로 읽는다. */
typedef struct hwcore hwcore;

/* path는 호출 중에만 빌리는 널 문자로 끝나는 UTF-8 경로다.
   실패하면 NULL이다. 성공하면 호출자가 핸들을 맡아 정확히 한 번 닫는다. */
hwcore *hwcore_open(const char *path);

/* 두 개수를 호출자의 서로 다른 size_t 변수에 쓴다. 둘 다 필요하다. */
int hwcore_counts(const hwcore *h, size_t *inputs, size_t *outputs);

/* 두 배열은 호출자 소유다. 각 호출 동안 해당 개수만큼 유효한 float(32비트)
   공간을 제공한다. 개수는 회로와 정확히 맞아야 하며 0일 때만 NULL도 된다.
   입력 칸 순서로 다음 한 틱의 값을 복사한다. 다시 넣으면 덮어쓴다.
   넣기 실패 시 이전에 준비한 입력을 유지한다. 범위와 비트는 틱에서 검사한다. */
int hwcore_set_inputs(hwcore *h, const float *values, size_t count);

/* 준비한 입력이 없으면 저장된 값을 쓴다. 성공 시 1부터 시작하는 틱 번호,
   실패 시 0이다. 일반 실행 오류는 틱 번호, 기억과 직전 성공 출력을 바꾸지
   않는다. 성공과 실패 모두 준비한 입력을 비운다. */
uint64_t hwcore_tick(hwcore *h);

/* 마지막 성공 틱의 출력을 회로 순서로 복사한다. 첫 성공 전에는 실패한다. */
int hwcore_read_outputs(const hwcore *h, float *values, size_t count);

/* NULL은 무시한다. 닫은 핸들은 다시 쓰거나 닫을 수 없다. free를 쓰지 않는다. */
int hwcore_close(hwcore *h);

/* 같은 스레드에서 마지막 호출이 남긴 UTF-8 문자열이다. 처음과 성공 직후에는
   빈 문자열이다. 이 조회를 제외한 다음 hwcore 호출이나 스레드 종료 전까지만
   유효하다. 수정하거나 해제하지 않는다. 더 오래 쓰려면 호출자가 복사한다. */
const char *hwcore_last_error(void);

#ifdef __cplusplus
}
#endif
#endif
