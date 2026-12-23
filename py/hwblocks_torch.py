"""학습 검사와 토치 전용 작업에서 쓰는 의존성 확인."""
import sys


def load_torch(target=None):
    """대상이 없으면 토치가 설치되지 않았을 때만 넘파이 검사를 허용한다."""
    try:
        import torch
        return torch
    except (ImportError, OSError) as exc:
        if target is None and isinstance(exc, ModuleNotFoundError) and exc.name == 'torch':
            return None
        print(f'{target or "학습 검사"}에서 torch를 불러올 수 없습니다 ({sys.executable}, {exc}). '
              'numpy와 torch가 있는 파이썬으로 실행하세요. 셸 검사에서는 HW_PYTHON으로 지정하세요. '
              '토치 없이 학습만 검사하려면 numpy가 있는 파이썬으로 '
              'HW_PYTHON=/경로/python bash tools/check_all.sh --train-only 를 실행하세요.',
              file=sys.stderr)
        raise SystemExit(2)
