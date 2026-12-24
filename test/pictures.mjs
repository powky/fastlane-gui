// Pictures for the demo and the tests, drawn here: plain shapes, that weigh a few kilobytes at the size of a real phone.

import { crc32, deflateSync } from 'node:zlib';

const hex = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));

/**
 * A PNG of that size. `shapes` go one over another: { x, y, w, h, r, color }, where `r` is how round its corners are. With
 * `alpha` it has room for a transparency, as the ones of a simulator do.
 */
export function png(width, height, { background = '#f4f5f7', shapes = [], alpha = false } = {}) {
  const dot = alpha ? 4 : 3;
  const line = (length, color) => Buffer.alloc(length * dot, Buffer.from(alpha ? [...hex(color), 255] : hex(color)));
  const plain = line(width, background);
  const lines = shapes.map((shape) => ({ r: 0, ...shape, paint: line(shape.w, shape.color) }));
  const data = Buffer.alloc((width * dot + 1) * height);
  let above = Buffer.alloc(width * dot);
  for (let y = 0; y < height; y++) {
    const now = Buffer.from(plain);
    for (const { x, y: top, w, h, r, paint } of lines) {
      if (y < top || y >= top + h) continue;
      const corner = Math.max(top + r - y - 0.5, y + 0.5 - (top + h - r), 0);
      const inset = Math.round(r - Math.sqrt(Math.max(0, r * r - corner * corner)));
      paint.copy(now, (x + inset) * dot, 0, Math.max(0, (w - inset * 2) * dot));
    }
    // Each line goes as what changes from the one above, which is almost always nothing.
    const at = y * (width * dot + 1);
    data[at] = 2;
    for (let i = 0; i < now.length; i++) data[at + 1 + i] = now[i] - above[i];
    above = now;
  }
  const piece = (name, body) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(name, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, alpha ? 6 : 2], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), piece('IHDR', head), piece('IDAT', deflateSync(data, { level: 9 })), piece('IEND', Buffer.alloc(0))]);
}

/** The beginning of a JPEG of that size: enough for whoever looks at what a file is. */
export function jpeg(width, height) {
  const size = Buffer.alloc(19, 0);
  size.set([0xff, 0xc0, 0, 17, 8]);
  size.writeUInt16BE(height, 5);
  size.writeUInt16BE(width, 7);
  size[9] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.alloc(9), size, Buffer.from([0xff, 0xd9])]);
}
