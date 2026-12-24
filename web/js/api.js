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

async function request(method, route, { json, body: file, signal } = {}) {
  let response;
  try {
    response = await fetch(route, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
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
  if (response.status === 401 && token && !route.startsWith('/api/login') && !route.startsWith('/api/enter')) {
    setSession(null);
    onSignedOut();
  }
  throw new ApiError(response.status, body);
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
    onLost();
    await wait(Math.min(10_000, 500 * 2 ** tries++));
  }
}
