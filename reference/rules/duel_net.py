"""듀얼 손배선 relu 망 - 원본 <내부 저장소>/scopelib/handwired_lab.py 의 듀얼망만들기(686~722줄)만 옮긴 것.
학습 없음, 가중치는 손으로 정한 상수. 원본과 같은지는 tools/core_copy_check.py 가 가중치로 대조한다."""
스레드상한 = 2
듀얼좁은폭 = 1e-6   # 문턱을 계단으로 만드는 폭 e (원본 683줄과 같은 값)


def 듀얼망만들기(뒤집기: bool = False):
    import torch
    import torch.nn as nn
    torch.set_num_threads(스레드상한)
    net = nn.Sequential(nn.Linear(8, 6), nn.ReLU(), nn.Linear(6, 3), nn.ReLU(), nn.Linear(3, 5))
    with torch.no_grad():
        for p in net.parameters():
            p.zero_()
        듀얼가중치채우기([(net[i].weight, net[i].bias) for i in (0, 2, 4)], 뒤집기)
    net.eval()
    return net


def 듀얼가중치채우기(층들, 뒤집기=False):
    """토치 망과 넘파이 검사에 같은 손배선을 쓴다. 모든 층은 0으로 시작한다."""
    from duel_oracle import A_FORWARD, A_BACK, A_ATTACK, A_GUARD, A_WAIT
    e = 듀얼좁은폭
    (W1, b1), (W2, _), (W3, b3) = 층들
    W1[0, 0], b1[0] = 1 / e, -0.25 / e + 1
    W1[1, 0], b1[1] = 1 / e, -0.25 / e
    W1[2, 7] = 1 / e
    W1[3, 7], b1[3] = 1 / e, -1.0
    W1[4, 3] = 1.0
    W1[5, 4] = 1.0
    W2[0, 0], W2[0, 1] = 1.0, -1.0                                         # 전진
    W2[1, 5], W2[1, 2], W2[1, 3], W2[1, 0], W2[1, 1] = 1.0, -1.0, 1.0, -1.0, 1.0   # 공격
    W2[2, 4], W2[2, 0], W2[2, 1] = 1.0, -1.0, 1.0                          # 막기
    공, 막 = (A_GUARD, A_ATTACK) if 뒤집기 else (A_ATTACK, A_GUARD)
    W3[A_FORWARD, 0], W3[공, 1], W3[막, 2] = 2.0, 2.0, 2.0
    b3[A_WAIT], b3[A_BACK] = 1.0, -1.0
