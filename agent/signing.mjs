// The upload key of an Android app: finding the one it has, or making one. Its password is made up here, goes to its
// key.properties and shows nowhere else.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError } from '../shared/definition.mjs';
import { tilde, writeFile } from './config.mjs';

export async function createSigning(base, { name, android }, env) {
  if (!/^[A-Za-z]\w*(\.\w+)+$/.test(android ?? '')) throw new DefinitionError('Write the Android package first, like com.yourcompany.app');
  const folder = path.join(base, 'keys', android);
  const properties = path.join(folder, 'key.properties');
  if (fs.existsSync(properties)) return { path: tilde(properties), created: false };
  const store = path.join(folder, 'upload-keystore.p12');
  if (fs.existsSync(store)) throw new DefinitionError(`There is already a key in ${tilde(store)} without its key.properties. I won't touch it: recover that file from your backup.`);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const password = randomBytes(24).toString('base64url');
  const owner = String(name ?? android).replace(/[^\p{L}\p{N} .-]/gu, '').slice(0, 60) || android;
  try {
    await new Promise((resolve, reject) => {
      execFile(
        'keytool',
        ['-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-alias', 'upload', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', `CN=${owner}`, '-storepass:env', 'FASTLANE_GUI_STORE_PASSWORD'],
        { env: { ...env, FASTLANE_GUI_STORE_PASSWORD: password }, timeout: 60_000 },
        // Without Java, macOS has a keytool that only says so.
        (error, stdout, stderr) => (error ? reject(error.code === 'ENOENT' || /unable to locate a java runtime/i.test(stderr) ? new DefinitionError('Java is missing on your Mac: keytool comes with it') : new DefinitionError(`keytool couldn't create the key: ${(stderr || stdout).trim().split('\n')[0]}`)) : resolve()),
      );
    });
    fs.chmodSync(store, 0o600);
    // First under another name, so there is never a key without its password.
    writeFile(properties, `# The upload key of ${android}. Keep this file and the .p12 in your password manager.\nstoreFile=${store}\nstorePassword=${password}\nkeyAlias=upload\nkeyPassword=${password}\n`);
  } catch (error) {
    if (!fs.existsSync(properties)) fs.rmSync(store, { force: true });
    throw error;
  }
  return { path: tilde(properties), created: true };
}
