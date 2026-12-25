// Talking to the panel. The session goes in a header, never in a cookie, so no other page can use it.

import { remember, remembered } from './dom.js';

let token = remembered('session', null);
let onSignedOut = () => {};

export const signedIn = () => token !== null;
export function whenSignedOut(work) {
  onSignedOut = work;
}
export function setSession(value) {
  token = value;
  remember('session', value);
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? (status ? `The panel answered ${status}` : "Can't reach the panel"));
    this.status = status;
    this.body = body ?? {};
  }
}

/** Until another session comes in the place of this one. */
let renewal = null;

async function request(method, route, options = {}) {
  const { json, body: file, signal, renews = false } = options;
  if (!renews) await renewal;
  const used = token;
  let response;
  try {
    response = await fetch(route, {
      method,
      headers: { ...(used ? { Authorization: `Bearer ${used}` } : {}), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: json === undefined ? file : JSON.stringify(json),
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(0);
  }
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  // Of what somebody tries at the door, a no isn't about the session that this browser has.
  if (response.status === 401 && used && !/^\/api\/(login|enter|start|recover)\b/.test(route)) {
    // Another tab of this browser may have changed it: then it is that one, and nobody has to sign in again.
    if (token === used) token = remembered('session', null) ?? used;
    if (token !== null && token !== used) return request(method, route, options);
    if (token !== null) {
      setSession(null);
      onSignedOut();
    }
  }
  throw new ApiError(response.status, body);
}

/** Asks for what closes this session and leaves another one. Whatever else this page asks for meanwhile waits for that one. */
export async function renew(route, json) {
  let done;
  renewal = new Promise((resolve) => (done = resolve));
  try {
    const answer = await (await request('POST', route, { json, renews: true, signal: AbortSignal.timeout(60_000) })).json();
    setSession(answer.token);
    return answer;
  } finally {
    renewal = null;
    done();
  }
}

export const api = {
  get: async (route) => (await request('GET', route)).json(),
  post: async (route, json = {}) => (await request('POST', route, { json })).json(),
  put: async (route, json = {}) => (await request('PUT', route, { json })).json(),
  patch: async (route, json = {}) => (await request('PATCH', route, { json })).json(),
  delete: async (route) => (await request('DELETE', route)).json(),
  raw: (route) => request('GET', route),
  /** Sends a file as it is. */
  upload: async (route, body) => (await request('POST', route, { body })).json(),
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SILENCE = 40_000;

/** Follows what happens in the panel, for as long as the page is open. */
export async function follow({ onOpen, onMessage, onLost }) {
  let tries = 0;
  while (signedIn()) {
    const used = token;
    const quiet = new AbortController();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => quiet.abort(), SILENCE);
    };
    // A phone that comes back from being locked doesn't wait for the silence to notice.
    const back = () => document.visibilityState === 'visible' && Date.now() - lastSign > 20_000 && quiet.abort();
    let lastSign = Date.now();
    document.addEventListener('visibilitychange', back);
    try {
      alive();
      const response = await request('GET', '/api/events', { signal: quiet.signal });
      tries = 0;
      await onOpen();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        alive();
        lastSign = Date.now();
        const parts = (rest + value).split('\n\n');
        rest = parts.pop();
        for (const part of parts) if (part.startsWith('data: ')) onMessage(JSON.parse(part.slice(6)));
      }
    } catch (error) {
      if (error.status === 401) return;
    } finally {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
    }
    // Nothing was lost when another session came in the place of this one: it goes on with that one.
    await renewal;
    if (token !== used) continue;
    onLost();
    await wait(Math.min(10_000, 500 * 2 ** tries++));
  }
}
