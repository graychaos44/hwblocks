"""학습 연결 검사에서 토치 연산 순서 차이와 회로 오류를 구별한다."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'py'))
import hwblocks_connect as C


class LearnedAudit(unittest.TestCase):
    def test_ledger(self):
        record = dict(id='시험', accuracy=1.0, test_states=10, bit_mismatches=0,
                      torch_max_abs=1e-6, torch_bit_differences=42)
        result = dict(record, torch_max_abs=2e-6, torch_bit_differences=41)
        changes = C.audit_record(record, result)
        self.assertEqual(set(changes), {'torch_max_abs', 'torch_bit_differences'})
        self.assertEqual(changes['torch_bit_differences'], {'recorded': 42, 'measured': 41})
        for key in ('accuracy', 'test_states', 'bit_mismatches'):
            with self.assertRaises(AssertionError):
                C.audit_record(record, {**result, key: result[key] + 1})

    def test_scores(self):
        x = C.np.array([[0, 1], [1, 1]], dtype=C.np.float32)
        if C.torch is None:
            net = [(C.np.full((n, d), .125, C.np.float32), C.np.full(n, .125, C.np.float32))
                   for d, n in ((2, 16), (16, 2))]
        else:
            net = C.Connector(2, 2)
            with C.torch.no_grad():
                for parameter in net.parameters():
                    parameter.fill_(0.125)
        y = C.raw_forward(net, x)
        C.check_raw_scores(net, x, C.np.nextafter(y, 0), y)
        for bad in (y + 1, y * float('nan'), y[:1]):
            with self.assertRaises(AssertionError):
                C.check_raw_scores(net, x, bad, y)
            with self.assertRaises(AssertionError):
                C.check_raw_scores(net, x, y, bad)

    if C.torch is None:
        def test_numpy_decisions(self):
            # 듀얼은 자르기 전 최댓값을 고른다. 동점과 거리 문턱도 검사한다.
            pred = C.np.array([[.1, 2, -1, 3, 3, 4, 2, -1],
                               [.1, 2, -1, 3, 4, 4, 2, -1],
                               [.25, 0, 0, 0, 1, 1, 1, 0]], C.np.float32)
            duel = C.numpy_adapt(pred, 'duel')
            C.np.testing.assert_array_equal(duel[0, 1:], [0, 0, 1, 0, 2, 1, 0])
            C.np.testing.assert_array_equal(C.body_forward(duel, 'duel'), [3, 2, 0])
            timer = C.np.array([[[.5, 1.5], [0, 16], [0, 1]], [[0, 5], [1, 17], [1, -2]]], C.np.float32)
            state = C.numpy_adapt(timer, 'state')
            C.np.testing.assert_array_equal(state[1, :, 1], [5, 16, 0])
            C.np.testing.assert_array_equal(C.body_forward(state, 'state'), [[1, 1, 0], [0, 1, 0]])
            board = C.np.zeros((3, 42), C.np.float32)
            board[1:, 35:38] = .5
            board[2, [27, 34, 41]] = -1
            C.np.testing.assert_array_equal(C.body_forward(C.numpy_adapt(board, 'connect4'), 'connect4'), [-1, 3, 6])


if __name__ == '__main__':
    unittest.main()
