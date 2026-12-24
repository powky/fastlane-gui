// A QR code of a short text, like the address of the panel or of a file, for the camera of a phone. It is the standard
// one (ISO 18004) with only what that needs: bytes, a medium correction, and the sizes up to 331 characters.

/** For each size from 1: how many codewords of correction each block has, and how many blocks. */
const CORRECTION = [[10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5], [30, 5], [22, 8], [22, 9]];
/** How the format says «medium». */
const MEDIUM = 0;

const sizeOf = (version) => version * 4 + 17;

/** Where the small squares go, in each direction. */
function marksOf(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => sizeOf(version) - 7 - (count - 2 - i) * step)];
}

/** The bits that are left for data and correction. */
function roomOf(version) {
  const marks = marksOf(version).length;
  return (16 * version + 128) * version + 64 - (marks ? (25 * marks - 10) * marks - 55 : 0) - (version >= 7 ? 36 : 0);
}

// ── the correction: Reed-Solomon over the bytes ──────────────────────────────

function times(a, b) {
  let product = 0;
  for (let i = 7; i >= 0; i--) product = (product << 1) ^ ((product >>> 7) * 0x11d) ^ (((b >>> i) & 1) * a);
  return product & 0xff;
}

function divisorOf(degree) {
  const out = [...new Array(degree - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) out[j] = times(out[j], root) ^ (out[j + 1] ?? 0);
    root = times(root, 2);
  }
  return out;
}

function remainderOf(data, divisor) {
  const out = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ out.shift();
    out.push(0);
    divisor.forEach((one, i) => (out[i] ^= times(one, factor)));
  }
  return out;
}

/** The data in blocks, each one with its correction, and all of them shuffled together. */
function codewordsOf(data, version) {
  const [each, count] = CORRECTION[version - 1];
  const total = Math.floor(roomOf(version) / 8);
  const short = Math.floor(total / count) - each;
  const longs = total % count;
  const divisor = divisorOf(each);
  let at = 0;
  const blocks = Array.from({ length: count }, (_, i) => {
    const part = data.slice(at, (at += short + (i < count - longs ? 0 : 1)));
    return { part, extra: remainderOf(part, divisor) };
  });
  const out = [];
  for (let i = 0; i <= short; i++) for (const { part } of blocks) if (i < part.length) out.push(part[i]);
  for (let i = 0; i < each; i++) for (const { extra } of blocks) out.push(extra[i]);
  return out;
}

/** The text as bytes, with its length in front and filled up to the size. */
function dataOf(bytes, version) {
  const [each, count] = CORRECTION[version - 1];
  const room = Math.floor(roomOf(version) / 8) - each * count;
  const bits = [];
  const add = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  add(4, 4);
  add(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) add(byte, 8);
  if (bits.length > room * 8) return null;
  add(0, Math.min(4, room * 8 - bits.length));
  add(0, (8 - (bits.length % 8)) % 8);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; out.length < room; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0, (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard it would be to read: long runs, blocks of one color, what looks like a corner, and too much of one color. */
function penaltyOf(grid) {
  const size = grid.length;
  let total = 0;
  const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) total += run - 2;
        run = 1;
      }
    }
    const text = line.map(Number).join('');
    for (const shape of ['10111010000', '00001011101']) for (let at = text.indexOf(shape); at >= 0; at = text.indexOf(shape, at + 1)) total += 40;
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (grid[y][x] === grid[y][x + 1] && grid[y][x] === grid[y + 1][x] && grid[y][x] === grid[y + 1][x + 1]) total += 3;
  const dark = grid.flat().filter(Boolean).length;
  return total + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}

/** The code as rows of true (dark) and false. Without room for the text, an error. */
export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  const version = CORRECTION.findIndex((_, i) => dataOf(bytes, i + 1)) + 1;
  if (!version) throw new Error('That text is too long for a QR code');
  const size = sizeOf(version);
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const put = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid[y][x] = dark;
    fixed[y][x] = true;
  };

  for (let i = 0; i < size; i++) {
    put(6, i, i % 2 === 0);
    put(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const far = Math.max(Math.abs(dx), Math.abs(dy));
      put(cx + dx, cy + dy, far !== 2 && far !== 4);
    }
  }
  const marks = marksOf(version);
  const last = marks.length - 1;
  marks.forEach((x, i) => marks.forEach((y, j) => {
    // Three of them would fall on the corners.
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) put(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));

  const format = (mask) => {
    const data = (MEDIUM << 3) | mask;
    let rest = data;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((data << 10) | rest) ^ 0x5412;
    const bit = (i) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) put(8, i, bit(i));
    put(8, 7, bit(6));
    put(8, 8, bit(7));
    put(7, 8, bit(8));
    for (let i = 9; i < 15; i++) put(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) put(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) put(8, size - 15 + i, bit(i));
    put(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      put(a, b, dark);
      put(b, a, dark);
    }
  }

  const words = codewordsOf(dataOf(bytes, version), version);
  let n = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (fixed[y][x] || n >= words.length * 8) continue;
      grid[y][x] = ((words[n >>> 3] >>> (7 - (n & 7))) & 1) === 1;
      n++;
    }
  }

  const flip = (mask) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) grid[y][x] = !grid[y][x];
  };
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    format(mask);
    const penalty = penaltyOf(grid);
    if (!best || penalty < best.penalty) best = { mask, penalty };
    flip(mask);
  }
  flip(best.mask);
  format(best.mask);
  return grid;
}

/** The same for a terminal, two rows in each line. It brings its own light border, also over a dark background. */
export function qrText(text) {
  const code = qr(text);
  const wide = code.length + 4;
  const blank = new Array(wide).fill(false);
  const rows = [blank, blank, ...code.map((row) => [false, false, ...row, false, false]), blank, blank];
  const out = [];
  for (let y = 0; y < rows.length; y += 2) out.push(rows[y].map((top, x) => (top ? (rows[y + 1]?.[x] ? ' ' : '▄') : rows[y + 1]?.[x] ? '▀' : '█')).join(''));
  return out.map((line) => `\u001b[97;40m${line}\u001b[0m`).join('\n');
}
