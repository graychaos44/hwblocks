"""검사 도구 공통 환경 (파이썬). 규칙은 tools/hw_env.sh 와 같다.

python(): HW_PYTHON > ~/.config/hwblocks/python 에 적은 경로(있으면) > sys.executable.
pin(): 계산을 코어에 묶는 앞붙이 명령 목록. HW_PIN_CMD 가 있으면 그것(빈값 또는 none 이면 []),
       없으면 리눅스에서 taskset -c 8-23 이 실제로 되는 때만 붙이고 아니면 [].
"""
import os, shlex, subprocess, sys

LOCAL_PYTHON_FILE = os.path.expanduser('~/.config/hwblocks/python')


def _local_python():
    try:
        p = open(LOCAL_PYTHON_FILE).read().strip()
    except OSError:
        return None
    return p if p and os.access(p, os.X_OK) else None


def python():
    if os.environ.get('HW_PYTHON'):
        return os.environ['HW_PYTHON']
    if _local_python():
        return _local_python()
    return sys.executable or 'python3'


def pin():
    v = os.environ.get('HW_PIN_CMD')
    if v is not None:
        v = v.strip()
        return [] if v in ('', 'none') else shlex.split(v)
    if sys.platform.startswith('linux'):
        try:
            if subprocess.run(['taskset', '-c', '8-23', 'true'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
                return ['taskset', '-c', '8-23']
        except OSError:
            pass
    return []


def pin_core(core):
    """한 코어에만 묶는 앞붙이. pin() 이 taskset -c 형태이면 그 코어 하나로, 다른 명령이면 그대로, 없으면 []."""
    p = pin()
    return ['taskset', '-c', str(core)] if p[:2] == ['taskset', '-c'] else p
