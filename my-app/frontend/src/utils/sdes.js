// All permutation positions are one-based, matching the contract specification.
export const P10 = [3, 5, 2, 7, 4, 10, 1, 9, 8, 6];
export const P8 = [6, 3, 7, 4, 8, 5, 10, 9];
export const IP = [2, 6, 3, 1, 4, 8, 5, 7];
export const EP = [4, 1, 2, 3, 2, 3, 4, 1];
export const P4 = [2, 4, 3, 1];
export const IP_INVERSE = [4, 1, 3, 5, 7, 2, 8, 6];
export const S0 = [[1, 0, 3, 2], [3, 2, 1, 0], [0, 2, 1, 3], [3, 1, 3, 2]];
export const S1 = [[0, 1, 2, 3], [2, 0, 1, 3], [3, 0, 1, 0], [2, 1, 0, 3]];

export const isBits = (value, length) => typeof value === 'string' && new RegExp(`^[01]{${length}}$`).test(value) && value.length === length;
export const permute = (bits, positions) => positions.map((position) => bits[position - 1]).join('');
export const xorBits = (left, right) => [...left].map((bit, i) => bit === right[i] ? '0' : '1').join('');

function rotateHalves(bits, amount) {
  const left = bits.slice(0, 5), right = bits.slice(5);
  return left.slice(amount) + left.slice(0, amount) + right.slice(amount) + right.slice(0, amount);
}

export function generateKeys(key) {
  if (!isBits(key, 10)) throw new Error('Key must be exactly 10 binary digits (0 or 1).');
  const p10 = permute(key, P10);
  const ls1 = rotateHalves(p10, 1);
  const ls2 = rotateHalves(ls1, 2);
  return { p10, ls1, k1: permute(ls1, P8), ls2, k2: permute(ls2, P8) };
}

function sboxLookup(bits, matrix) {
  const row = parseInt(bits[0] + bits[3], 2);
  const column = parseInt(bits.slice(1, 3), 2);
  const value = matrix[row][column];
  return { input: bits, row, column, value, output: value.toString(2).padStart(2, '0') };
}

export function roundFunction(block, roundKey) {
  const left = block.slice(0, 4), right = block.slice(4);
  const expanded = permute(right, EP);
  const mixed = xorBits(expanded, roundKey);
  const s0 = sboxLookup(mixed.slice(0, 4), S0);
  const s1 = sboxLookup(mixed.slice(4), S1);
  const combined = s0.output + s1.output;
  const p4 = permute(combined, P4);
  const newLeft = xorBits(left, p4);
  return { input: block, left, right, key: roundKey, expanded, mixed, s0, s1,
    combined, p4, new_left: newLeft, output: newLeft + right };
}

export function decryptBlock(key, ciphertext) {
  if (!isBits(ciphertext, 8)) throw new Error('Ciphertext must be exactly 8 binary digits (0 or 1).');
  const schedule = generateKeys(key);
  const ip = permute(ciphertext, IP);
  const round1 = roundFunction(ip, schedule.k2);
  const sw = round1.output.slice(4) + round1.output.slice(0, 4);
  const round2 = roundFunction(sw, schedule.k1);
  return { key_schedule: schedule, ip, round1, sw, round2, plaintext: permute(round2.output, IP_INVERSE) };
}
