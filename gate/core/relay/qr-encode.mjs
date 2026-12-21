/**
 * A byte-mode QR encoder for the relay pairing link (versions 1–10, error
 * correction level M), so the Gate's local pairing page can show a code the
 * phone's own camera opens as a `versutus://relay` link.
 *
 * The existing qr-code.mjs encodes only the 21×21 alphanumeric pairing code;
 * a link with a public key in it needs more room. This follows ISO/IEC 18004
 * and Project Nayuki's reference structure: data codewords, Reed–Solomon
 * blocks interleaved, function patterns, the lowest-penalty mask, then the
 * format and version information.
 */

// Per version 1..10 at level M: [ecc codewords per block, blocks in group 1,
// data codewords per group-1 block, blocks in group 2, data per group-2 block].
const LEVEL_M = [
  null,
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
];

const ALIGNMENT = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/** Level M's two format bits. */
const ECC_M_BITS = 0b00;

function dataCapacity(version) {
  const [, b1, d1, b2, d2] = LEVEL_M[version];
  return b1 * d1 + b2 * d2;
}

// ---- Reed–Solomon over GF(256) with polynomial 0x11d ------------------------

function gfMultiply(left, right) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((right >>> bit) & 1) * left;
  }
  return product;
}

function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let index = 0; index < degree; index += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    divisor.forEach((coefficient, index) => { result[index] ^= gfMultiply(coefficient, factor); });
  }
  return result;
}

// ---- Data codewords ----------------------------------------------------------

function appendBits(bits, value, length) {
  for (let index = length - 1; index >= 0; index -= 1) bits.push((value >>> index) & 1);
}

function pickVersion(byteLength) {
  for (let version = 1; version <= 10; version += 1) {
    const countBits = version <= 9 ? 8 : 16;
    if (4 + countBits + byteLength * 8 <= dataCapacity(version) * 8) return version;
  }
  throw new RangeError('QR payload is too long for a version 10 code');
}

function codewords(bytes, version) {
  const bits = [];
  appendBits(bits, 0b0100, 4); // byte mode
  appendBits(bits, bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) appendBits(bits, byte, 8);
  const capacityBits = dataCapacity(version) * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let index = 0; index < bits.length; index += 8) {
    data.push(bits.slice(index, index + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let pad = 0; data.length < dataCapacity(version); pad += 1) data.push(pad % 2 === 0 ? 0xec : 0x11);

  // Split into blocks, add error correction, interleave.
  const [eccLength, b1, d1, b2, d2] = LEVEL_M[version];
  const blocks = [];
  let offset = 0;
  for (let index = 0; index < b1 + b2; index += 1) {
    const length = index < b1 ? d1 : d2;
    blocks.push(data.slice(offset, offset + length));
    offset += length;
  }
  const divisor = rsDivisor(eccLength);
  const ecc = blocks.map((block) => rsRemainder(block, divisor));
  const result = [];
  const longest = Math.max(d1, d2);
  for (let index = 0; index < longest; index += 1) {
    for (const block of blocks) if (index < block.length) result.push(block[index]);
  }
  for (let index = 0; index < eccLength; index += 1) {
    for (const block of ecc) result.push(block[index]);
  }
  return result;
}

// ---- Matrix ------------------------------------------------------------------

function sizeOf(version) {
  return version * 4 + 17;
}

function emptyMatrix(size) {
  return {
    modules: Array.from({ length: size }, () => new Array(size).fill(false)),
    isFunction: Array.from({ length: size }, () => new Array(size).fill(false)),
  };
}

function setFunction(matrix, x, y, dark) {
  matrix.modules[y][x] = dark;
  matrix.isFunction[y][x] = true;
}

function drawFinder(matrix, size, cx, cy) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(matrix, x, y, distance !== 2 && distance !== 4);
    }
  }
}

function drawAlignment(matrix, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      setFunction(matrix, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function formatBits(mask) {
  const data = (ECC_M_BITS << 3) | mask;
  let remainder = data;
  for (let index = 0; index < 10; index += 1) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  return ((data << 10) | remainder) ^ 0x5412;
}

function drawFormat(matrix, size, mask) {
  const bits = formatBits(mask);
  const bit = (index) => ((bits >>> index) & 1) !== 0;
  for (let index = 0; index <= 5; index += 1) setFunction(matrix, 8, index, bit(index));
  setFunction(matrix, 8, 7, bit(6));
  setFunction(matrix, 8, 8, bit(7));
  setFunction(matrix, 7, 8, bit(8));
  for (let index = 9; index < 15; index += 1) setFunction(matrix, 14 - index, 8, bit(index));
  for (let index = 0; index < 8; index += 1) setFunction(matrix, size - 1 - index, 8, bit(index));
  for (let index = 8; index < 15; index += 1) setFunction(matrix, 8, size - 15 + index, bit(index));
  setFunction(matrix, 8, size - 8, true); // the dark module
}

function drawVersion(matrix, size, version) {
  if (version < 7) return;
  let remainder = version;
  for (let index = 0; index < 12; index += 1) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  const bits = (version << 12) | remainder;
  for (let index = 0; index < 18; index += 1) {
    const dark = ((bits >>> index) & 1) !== 0;
    const a = size - 11 + (index % 3);
    const b = Math.floor(index / 3);
    setFunction(matrix, a, b, dark);
    setFunction(matrix, b, a, dark);
  }
}

function drawFunctionPatterns(matrix, size, version) {
  for (let index = 0; index < size; index += 1) {
    setFunction(matrix, 6, index, index % 2 === 0);
    setFunction(matrix, index, 6, index % 2 === 0);
  }
  drawFinder(matrix, size, 3, 3);
  drawFinder(matrix, size, size - 4, 3);
  drawFinder(matrix, size, 3, size - 4);
  const positions = ALIGNMENT[version];
  for (const cy of positions) {
    for (const cx of positions) {
      const nearFinder = (cx === 6 && cy === 6)
        || (cx === 6 && cy === positions[positions.length - 1])
        || (cx === positions[positions.length - 1] && cy === 6);
      if (!nearFinder) drawAlignment(matrix, cx, cy);
    }
  }
  drawFormat(matrix, size, 0); // reserve; redrawn with the chosen mask
  drawVersion(matrix, size, version);
}

function drawData(matrix, size, data) {
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical += 1) {
      for (let column = 0; column < 2; column += 1) {
        const x = right - column;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vertical : vertical;
        if (!matrix.isFunction[y][x] && index < data.length * 8) {
          matrix.modules[y][x] = ((data[index >>> 3] >>> (7 - (index & 7))) & 1) !== 0;
          index += 1;
        }
      }
    }
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(matrix, size, mask) {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!matrix.isFunction[y][x] && MASKS[mask](x, y)) matrix.modules[y][x] = !matrix.modules[y][x];
    }
  }
}

/** ISO 18004 §7.8.3 penalty: runs, 2×2 blocks, finder-like patterns, balance. */
function penalty(modules, size) {
  let score = 0;
  const lines = [];
  for (let y = 0; y < size; y += 1) lines.push(modules[y]);
  for (let x = 0; x < size; x += 1) lines.push(modules.map((row) => row[x]));
  for (const line of lines) {
    let run = 1;
    for (let index = 1; index <= size; index += 1) {
      if (index < size && line[index] === line[index - 1]) {
        run += 1;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    const text = line.map((dark) => (dark ? '1' : '0')).join('');
    for (const pattern of ['10111010000', '00001011101']) {
      let from = text.indexOf(pattern);
      while (from !== -1) {
        score += 40;
        from = text.indexOf(pattern, from + 1);
      }
    }
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = modules[y][x];
      if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) score += 3;
    }
  }
  const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  const total = size * size;
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
  return score;
}

/**
 * The module matrix for `text` (UTF-8, byte mode, level M), as rows of
 * booleans, dark = true. `mask` forces a mask pattern; by default the one with
 * the lowest penalty is chosen.
 */
export function qrMatrix(text, { mask } = {}) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  const version = pickVersion(bytes.length);
  const size = sizeOf(version);
  const data = codewords(bytes, version);
  let best = null;
  const candidates = mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask];
  for (const candidate of candidates) {
    const matrix = emptyMatrix(size);
    drawFunctionPatterns(matrix, size, version);
    drawData(matrix, size, data);
    applyMask(matrix, size, candidate);
    drawFormat(matrix, size, candidate);
    const score = penalty(matrix.modules, size);
    if (!best || score < best.score) best = { score, modules: matrix.modules, mask: candidate, version };
  }
  return best.modules;
}

/** An SVG of the code with a four-module quiet zone, for the loopback page. */
export function qrSvg(text, { label = 'QR code' } = {}) {
  const matrix = qrMatrix(text);
  const size = matrix.length + 8;
  const path = matrix.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join('');
  const escaped = String(label).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escaped}"><rect width="${size}" height="${size}" fill="white"/><path d="${path}" fill="black"/></svg>`;
}
