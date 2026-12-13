const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const SIZE = 21;

function appendBits(bits, value, length) {
  for (let index = length - 1; index >= 0; index -= 1) bits.push((value >>> index) & 1);
}

function pairingData(text) {
  if (typeof text !== 'string' || text.length > 25 || [...text].some((char) => !ALPHANUMERIC.includes(char))) {
    throw new TypeError('QR payload must be at most 25 QR alphanumeric characters');
  }
  const bits = [];
  appendBits(bits, 0b0010, 4); // QR alphanumeric mode
  appendBits(bits, text.length, 9);
  for (let index = 0; index < text.length; index += 2) {
    const first = ALPHANUMERIC.indexOf(text[index]);
    if (index + 1 < text.length) appendBits(bits, first * 45 + ALPHANUMERIC.indexOf(text[index + 1]), 11);
    else appendBits(bits, first, 6);
  }
  const capacity = 19 * 8;
  appendBits(bits, 0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  const bytes = [];
  for (let index = 0; index < bits.length; index += 8) {
    bytes.push(bits.slice(index, index + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let pad = 0; bytes.length < 19; pad += 1) bytes.push(pad % 2 === 0 ? 0xec : 0x11);
  return bytes;
}

function multiply(left, right) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((right >>> bit) & 1) * left;
  }
  return product;
}

function errorCorrection(data) {
  let generator = [1];
  let root = 1;
  for (let degree = 0; degree < 7; degree += 1) {
    const next = Array(generator.length + 1).fill(0);
    generator.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= multiply(coefficient, root);
    });
    generator = next;
    root = multiply(root, 2);
  }
  const remainder = Array(7).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    for (let index = 0; index < remainder.length; index += 1) {
      remainder[index] ^= multiply(generator[index + 1], factor);
    }
  }
  return remainder;
}

function makeMatrix(codewords) {
  const modules = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, dark) => { modules[y][x] = dark; };

  for (const [centerX, centerY] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        const x = centerX + dx;
        const y = centerY + dy;
        if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) set(x, y, distance <= 3 && distance !== 2);
      }
    }
  }
  for (let index = 8; index < SIZE - 8; index += 1) {
    set(index, 6, index % 2 === 0);
    set(6, index, index % 2 === 0);
  }
  // Reserve and draw format information for error-correction L and mask 0.
  const formatValue = (0b01 << 3);
  let remainder = formatValue;
  for (let index = 0; index < 10; index += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  }
  const format = ((formatValue << 10) | remainder) ^ 0x5412;
  const bit = (index) => ((format >>> index) & 1) !== 0;
  for (let index = 0; index <= 5; index += 1) set(8, index, bit(index));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let index = 9; index < 15; index += 1) set(14 - index, 8, bit(index));
  for (let index = 0; index < 8; index += 1) set(SIZE - 1 - index, 8, bit(index));
  for (let index = 8; index < 15; index += 1) set(8, SIZE - 15 + index, bit(index));
  set(8, SIZE - 8, true);

  const dataBits = codewords.flatMap((byte) => Array.from({ length: 8 }, (_, index) => (byte >>> (7 - index)) & 1));
  let bitIndex = 0;
  let upward = true;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let offset = 0; offset < SIZE; offset += 1) {
      const y = upward ? SIZE - 1 - offset : offset;
      for (let dx = 0; dx < 2; dx += 1) {
        const x = right - dx;
        if (modules[y][x] !== null) continue;
        const raw = dataBits[bitIndex] ?? 0;
        bitIndex += 1;
        // Mask 0: (x + y) is even.
        set(x, y, (raw ^ Number((x + y) % 2 === 0)) !== 0);
      }
    }
    upward = !upward;
  }
  return modules;
}

/** Encode a short uppercase alphanumeric payload as a dependency-free QR v1-L matrix. */
export function pairingQrMatrix(payload) {
  const data = pairingData(payload);
  return makeMatrix([...data, ...errorCorrection(data)]);
}

