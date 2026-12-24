// Taking the transparency out of a PNG. The screenshots of a simulator bring room for one that they don't use, and the
// stores turn them down for it. What could be seen through goes over white, and the rest stays as it was, dot by dot.

import { promisify } from 'node:util';
import { crc32, deflate, inflate } from 'node:zlib';

/** Opened, a picture weighs much more. One of the biggest tablets, with its transparency, fits here. */
const MOST = 64 * 1024 * 1024;
/** What says how the colors have to be seen, and goes along. */
const COLOR = new Set(['gAMA', 'cHRM', 'sRGB', 'iCCP', 'pHYs']);

function piece(name, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(name, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}

function* piecesOf(bytes) {
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    yield { name: bytes.toString('latin1', at + 4, at + 8), data: bytes.subarray(at + 8, at + 8 + length) };
    at += length + 12;
  }
}

/** The one that is closest to where the three around it point: it is how PNG calls its fourth way of guessing. */
function nearest(left, up, corner) {
  const guess = left + up - corner;
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
  return a <= b && a <= c ? left : b <= c ? up : corner;
}
const guessOf = (filter, left, up, corner) => (filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : nearest(left, up, corner));

/** They go one at a time: several of them opened at once don't fit in what the panel has. */
let turn = Promise.resolve();

/** The same picture without its transparency, or null when it is of a kind that isn't handled here. */
export function withoutAlpha(bytes) {
  const mine = turn.then(() => flatten(bytes));
  turn = mine.catch(() => {});
  return mine;
}

async function flatten(bytes) {
  const pieces = [...piecesOf(bytes)];
  const head = pieces[0].data;
  const [width, height, depth, color, interlaced] = [head.readUInt32BE(0), head.readUInt32BE(4), head[8], head[9], head[12]];
  const before = pieces.slice(1, pieces.findIndex(({ name }) => name === 'IDAT'));
  const image = Buffer.concat(pieces.filter(({ name }) => name === 'IDAT').map(({ data }) => data));
  const put = (kind, more, body) => {
    const top = Buffer.from(head);
    top[9] = kind;
    return Buffer.concat([bytes.subarray(0, 8), piece('IHDR', top), ...more.map(({ name, data }) => piece(name, data)), piece('IDAT', body), piece('IEND', Buffer.alloc(0))]);
  };
  const colors = before.filter(({ name }) => COLOR.has(name));

  if (color === 3) {
    // With a list of colors, each one says how much it lets through.
    const [list, through] = ['PLTE', 'tRNS'].map((wanted) => before.find(({ name }) => name === wanted)?.data);
    const solid = Buffer.from(list);
    through.forEach((alpha, i) => [0, 1, 2].forEach((c) => (solid[i * 3 + c] = Math.round((solid[i * 3 + c] * alpha) / 255 + 255 - alpha))));
    return put(3, [...colors, { name: 'PLTE', data: solid }], image);
  }
  if (color === 0 || color === 2) return put(color, colors, image);
  if (interlaced || ![8, 16].includes(depth)) return null;

  const wide = depth / 8;
  const solid = color === 6 ? 3 : 1;
  const [dot, row] = [(solid + 1) * wide, (solid + 1) * wide * width];
  const [newDot, newRow] = [solid * wide, solid * wide * width];
  if ((row + 1) * height > MOST) return null;
  const data = await promisify(inflate)(image, { maxOutputLength: (row + 1) * height });
  if (data.length < (row + 1) * height) return null;
  const most = 2 ** depth - 1;
  const out = Buffer.allocUnsafe((newRow + 1) * height);
  let [above, now] = [Buffer.alloc(row), Buffer.alloc(row)];
  let [newAbove, fresh] = [Buffer.alloc(newRow), Buffer.alloc(newRow)];
  for (let y = 0; y < height; y++) {
    const from = y * (row + 1);
    const filter = data[from];
    for (let x = 0; x < row; x++) now[x] = data[from + 1 + x] + guessOf(filter, x >= dot ? now[x - dot] : 0, above[x], x >= dot ? above[x - dot] : 0);
    for (let x = 0; x < width; x++) {
      const at = x * dot;
      const alpha = wide === 1 ? now[at + solid] : now.readUInt16BE(at + solid * 2);
      for (let c = 0; c < solid; c++) {
        if (wide === 1) fresh[x * newDot + c] = alpha === most ? now[at + c] : Math.round((now[at + c] * alpha) / most + most - alpha);
        else fresh.writeUInt16BE(alpha === most ? now.readUInt16BE(at + c * 2) : Math.round((now.readUInt16BE(at + c * 2) * alpha) / most + most - alpha), x * newDot + c * 2);
      }
    }
    // Each line is written with the same way of guessing that it came with, which was chosen because it suited it.
    const to = y * (newRow + 1);
    out[to] = filter;
    for (let x = 0; x < newRow; x++) out[to + 1 + x] = fresh[x] - guessOf(filter, x >= newDot ? fresh[x - newDot] : 0, newAbove[x], x >= newDot ? newAbove[x - newDot] : 0);
    [above, now] = [now, above];
    [newAbove, fresh] = [fresh, newAbove];
  }
  return put(solid === 3 ? 2 : 0, colors, await promisify(deflate)(out));
}
