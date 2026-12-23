'use strict';
// 기준 구현(회로와 독립): CRC-8 다항식 0x07, 처음값 0, 비트는 MSB 우선.
function step(reg, bit) {
  const top = (reg >> 7) & 1;
  reg = (reg << 1) & 0xff;
  return (top ^ bit) ? reg ^ 0x07 : reg;
}
function crcBits(bits) { return bits.reduce(step, 0); }
function toBits(byte) { return Array.from({ length: 8 }, (_, i) => (byte >> (7 - i)) & 1); }
module.exports = { step, crcBits, toBits };
