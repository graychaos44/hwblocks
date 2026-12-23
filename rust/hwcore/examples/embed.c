/* 표준입력에서 한 틱 분량의 수를 읽을 때마다 틱 번호와 출력 비트를 쓴다. */
#include "hwcore.h"
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

_Static_assert(sizeof(float) == sizeof(uint32_t), "32비트 float가 필요합니다.");

int main(int argc, char **argv) {
    if (argc != 2) {
        fprintf(stderr, "사용법  %s 회로.hwc < 입력.txt\n", argv[0]);
        return 2;
    }

    int status = 1;
    size_t ni, no;
    float *input = NULL, *output = NULL;
    hwcore *h = hwcore_open(argv[1]);
    if (!h || hwcore_counts(h, &ni, &no) != 0) goto error;

    /* 두 배열은 한 번만 할당해서 계속 쓴다. */
    input = calloc(ni, sizeof(float));
    output = calloc(no, sizeof(float));
    if ((ni && !input) || (no && !output)) {
        fprintf(stderr, "배열을 할당할 수 없습니다.\n");
        goto done;
    }
    do {
        for (size_t i = 0; i < ni; ++i) {
            int n = scanf("%f", &input[i]);
            if (i == 0 && n == EOF && feof(stdin)) {
                status = 0;
                goto done;
            }
            if (n != 1) {
                fprintf(stderr, "한 틱에 숫자 %zu개가 필요합니다.\n", ni);
                goto done;
            }
        }
        if (hwcore_set_inputs(h, input, ni) != 0) goto error;
        uint64_t tick = hwcore_tick(h);
        if (!tick || hwcore_read_outputs(h, output, no) != 0) goto error;
        printf("%" PRIu64, tick);
        for (size_t i = 0; i < no; ++i) {
            uint32_t bits;
            memcpy(&bits, &output[i], sizeof(bits));
            printf(" 0x%08" PRIx32, bits);
        }
        putchar('\n');
    } while (ni != 0);  /* 입력 칸이 없는 회로는 한 틱만 진행한다. */
    status = 0;
    goto done;

error:
    /* 닫기 전에 오류를 읽는다. */
    fprintf(stderr, "%s\n", hwcore_last_error());
done:
    free(output);
    free(input);
    if (hwcore_close(h) != 0) return 1;
    return status;
}
