// Talking to the panel from the Mac: calls with the token, and the stream of what it asks for.
//
// They go through a socket file in ~/.fastlane-gui, which nobody else can open. A port wouldn't do: with the panel off
// or the tunnel down, another account of this Mac could take it, answer as if it were the panel and keep the token.

import http from 'node:http';
import { Readable } from 'node:stream';

export class PanelError extends Error {
  constructor(status, body) {
    super(body?.error || `the panel answered ${status}`);
    this.status = status;
    this.body = body ?? {};
  }
}

const SILENCE = 40_000;

export class Client {
  /** `socket` is that file. With `url` it goes to an address instead: the demo and the tests do. */
  constructor({ socket, url, token }) {
    const { hostname, port } = new URL(url ?? 'http://localhost');
    this.where = socket ? { socketPath: socket, host: 'localhost' } : { host: hostname, port };
    this.token = token;
  }

  /** The answer, once it starts to arrive. Nothing here follows a redirection: the panel never sends one. */
  async request(method, route, { body, json, headers = {}, timeout = 30_000, signal } = {}) {
    const signals = [signal, timeout && AbortSignal.timeout(timeout)].filter(Boolean);
    const stop = signals.length ? AbortSignal.any(signals) : undefined;
    const data = json === undefined ? body ?? '' : JSON.stringify(json);
    const answer = await new Promise((resolve, reject) => {
      const request = http.request({
        ...this.where, method, path: route, signal: stop, agent: false,
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Length': data instanceof Blob ? data.size : Buffer.byteLength(data), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      });
      request.on('error', (error) => reject(stop?.aborted ? stop.reason : error));
      request.on('response', resolve);
      if (data instanceof Blob) Readable.fromWeb(data.stream()).on('error', (error) => request.destroy(error)).pipe(request);
      else request.end(data);
    });
    const response = new Response(Readable.toWeb(answer), { status: answer.statusCode, headers: Object.entries(answer.headers).map(([name, value]) => [name, String(value)]) });
    if (!response.ok) throw new PanelError(response.status, await response.json().catch(() => null));
    return response;
  }

  async get(route, options) {
    return (await this.request('GET', route, options)).json();
  }

  async post(route, json = {}, options = {}) {
    return (await this.request('POST', route, { json, ...options })).json();
  }

  /** Follows an event stream until it ends, and throws then. A connection that went quiet counts as ended. */
  async follow(route, onMessage, { onOpen = () => {}, signal } = {}) {
    const silence = new AbortController();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => silence.abort(new Error('no signal from the panel')), SILENCE);
    };
    try {
      alive();
      const response = await this.request('GET', route, { timeout: 0, signal: signal ? AbortSignal.any([signal, silence.signal]) : silence.signal });
      onOpen();
      const decoder = new TextDecoder();
      let rest = '';
      for await (const chunk of response.body) {
        alive();
        const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n\n');
        rest = parts.pop();
        for (const part of parts) if (part.startsWith('data: ')) onMessage(JSON.parse(part.slice(6)));
      }
      throw new Error('the panel closed the connection');
    } catch (error) {
      throw silence.signal.aborted ? silence.signal.reason : error;
    } finally {
      clearTimeout(timer);
    }
  }
}
