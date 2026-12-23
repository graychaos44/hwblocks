'use strict';
// 기준 구현(회로와 독립): 나머지 연산을 쓰는 유클리드 호제법.
function gcd(a, b) { while (b) { [a, b] = [b, a % b]; } return a; }
module.exports = { gcd };
