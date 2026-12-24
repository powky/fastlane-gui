// Asking the stores: with patience for only so long, and with what they say when something is wrong in one sentence.

const PATIENCE = 12_000;

export const base64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

/** Asks for JSON. A «no» becomes an error with its `status` and the reason that the store gives. */
export async function ask(url, options = {}) {
  const answer = await fetch(url, { ...options, signal: AbortSignal.timeout(PATIENCE) });
  if (answer.status === 204) return null;
  const body = await answer.json().catch(() => null);
  if (answer.ok) return body;
  // Google says it in `error`, and Apple in a list of `errors`.
  const why = body?.error?.message ?? body?.error_description ?? body?.errors?.[0]?.detail ?? body?.errors?.[0]?.title ?? `it answered ${answer.status}`;
  throw Object.assign(new Error(why), { status: answer.status });
}
