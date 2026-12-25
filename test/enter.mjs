// Getting into a panel of the tests as a person does: the first time with the link that only the Mac makes, which creates the
// password, and after that with it.

export const PASSWORD = 'a long password for tests';

/** The token of a new session. `mac` is the one of the Mac. */
export async function enter(address, mac, headers = {}) {
  const post = async (route, json, more = {}) => (await fetch(address + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers, ...more }, body: JSON.stringify(json) })).json();
  const { code } = await post('/mac/code', {}, { Authorization: `Bearer ${mac}` });
  const { token, error } = code ? await post('/api/start', { code, password: PASSWORD }) : await post('/api/login', { password: PASSWORD });
  if (!token) throw new Error(`nobody got in: ${error}`);
  return token;
}
