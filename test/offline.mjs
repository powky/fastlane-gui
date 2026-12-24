// No test goes out: a store, like any other place with a name, is always a stand-in. `npm test` loads this before each
// file, so one that forgets its stand-in gets what it would get without a network, and never a real answer.

const real = globalThis.fetch;
globalThis.fetch = async (address, options) => {
  const { hostname } = new URL(address?.url ?? address);
  if (hostname !== 'localhost' && !hostname.endsWith('.localhost') && !/^[\d.]+$|^\[/.test(hostname)) throw new TypeError('fetch failed', { cause: new Error(`a test went looking for ${hostname}`) });
  return real(address, options);
};
