// Passkeys in this browser: making one, and signing with it. The device asks for the face, the finger or its code, and the key
// never leaves it.

import { api } from './api.js';

/** Whether this page can have them: they take HTTPS, or the computer itself, and a name instead of numbers. */
export const canHave = isSecureContext && typeof PublicKeyCredential === 'function' && !/^[\d.]+$|^\[/.test(location.hostname);

const written = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const read = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));

/** What the browser says when somebody closes its window, or when it isn't that device: in its words nobody understands it. */
const WHY = {
  NotAllowedError: 'It was left half way. Try again when you want',
  AbortError: 'It was left half way. Try again when you want',
  InvalidStateError: 'This device has one for this panel already',
};
async function ask(work) {
  try {
    return await work();
  } catch (error) {
    throw new Error(WHY[error.name] ?? "This browser can't use a passkey here", { cause: error });
  }
}

/** Whether this device can keep one by itself, without a security key. */
export const isEasy = async () => canHave && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false));

/** What a passkey of this panel signs, to say who they are. */
export async function sign() {
  const { challenge, place } = await api.post('/api/passkey');
  const { id, response } = await ask(() => navigator.credentials.get({ publicKey: { challenge: read(challenge), rpId: place, userVerification: 'required' } }));
  return { id, clientData: written(response.clientDataJSON), data: written(response.authenticatorData), signature: written(response.signature) };
}

/** Makes one in this device and tells the panel, which answers with all the ways in that there are now. */
export async function make() {
  const { challenge, place, owner, known } = await api.post('/api/passkeys/new');
  const { id, response } = await ask(() => navigator.credentials.create({ publicKey: {
    challenge: read(challenge),
    rp: { id: place, name: 'fastlane-gui' },
    user: { id: read(owner), name: 'fastlane-gui', displayName: 'fastlane-gui' },
    pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key', alg })),
    excludeCredentials: known.map((one) => ({ type: 'public-key', id: read(one) })),
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
  } }));
  return api.post('/api/passkeys', { id, clientData: written(response.clientDataJSON), data: written(response.getAuthenticatorData()), key: written(response.getPublicKey()) });
}
