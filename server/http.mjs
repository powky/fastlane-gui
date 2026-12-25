// The little HTTP the panel needs: errors with a status, JSON in and out, and event streams.

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function send(res, status, body, headers = {}) {
  const data = Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(data);
}

/** A whole body of up to `max` bytes. One that doesn't finish arriving in a minute, or in what `patience` says, is cut off. */
export async function readBytes(req, max, patience = 60_000) {
  if (Number(req.headers['content-length']) > max) throw new HttpError(413, 'It is too big');
  const chunks = [];
  let size = 0;
  const late = setTimeout(() => req.destroy(new HttpError(408, 'It took too long to arrive')), patience);
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > max) throw new HttpError(413, 'It is too big');
      chunks.push(chunk);
    }
  } finally {
    clearTimeout(late);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req, max = 512 * 1024, patience) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'JSON only');
  const data = await readBytes(req, max, patience);
  let value;
  try {
    value = data.length ? JSON.parse(data.toString('utf8')) : {};
  } catch {
    throw new HttpError(400, "The JSON can't be read");
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'An object was expected');
  return value;
}

export const isLoopback = (address = '') => address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

/** A set of open event streams. One that stops reading is dropped instead of filling the memory. */
export class Streams {
  constructor() {
    this.open = new Set();
    this.timer = setInterval(() => this.each((res) => res.write(': ping\n\n')), 15_000).unref();
  }

  /** `session` is whose it is, to cut it when that session is closed. */
  add(req, res, { session = null, onClose = () => {} } = {}) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write(': hello\n\n');
    res.socket?.setNoDelay(true);
    res.session = session;
    this.open.add(res);
    res.on('close', () => {
      this.open.delete(res);
      onClose();
    });
  }

  each(work) {
    for (const res of this.open) {
      if (res.writableLength > 8 * 1024 * 1024) res.destroy();
      else work(res);
    }
  }

  /** Ends the streams of the sessions that are not in `alive` any more. */
  keepOnly(alive) {
    for (const res of this.open) if (res.session !== null && !alive.has(res.session)) res.destroy();
  }

  send(message) {
    const data = `data: ${JSON.stringify(message)}\n\n`;
    this.each((res) => res.write(data));
  }

  close() {
    clearInterval(this.timer);
    for (const res of this.open) res.destroy();
  }
}
