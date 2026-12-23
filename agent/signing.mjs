// The upload key of an Android app: finding the one it has, or making one. Its password is made up here, goes to its
// key.properties and shows nowhere else.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError } from '../shared/definition.mjs';
import { tilde, writeFile } from './config.mjs';

export async function createSigning(base, { name, android }, env) {
  if (!/^[A-Za-z]\w*(\.\w+)+$/.test(android ?? '')) throw new DefinitionError('Primero escribe el paquete de Android, como com.tuempresa.app');
  const folder = path.join(base, 'keys', android);
  const properties = path.join(folder, 'key.properties');
  if (fs.existsSync(properties)) return { path: tilde(properties), created: false };
  const store = path.join(folder, 'upload-keystore.p12');
  if (fs.existsSync(store)) throw new DefinitionError(`Ya hay una llave en ${tilde(store)} sin su key.properties. No la toco: recupera ese archivo de tu copia.`);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const password = randomBytes(24).toString('base64url');
  const owner = String(name ?? android).replace(/[^\p{L}\p{N} .-]/gu, '').slice(0, 60) || android;
  try {
    await new Promise((resolve, reject) => {
      execFile(
        'keytool',
        ['-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-alias', 'upload', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', `CN=${owner}`, '-storepass:env', 'FASTLANE_GUI_STORE_PASSWORD'],
        { env: { ...env, FASTLANE_GUI_STORE_PASSWORD: password }, timeout: 60_000 },
        (error, stdout, stderr) => (error ? reject(error.code === 'ENOENT' ? new DefinitionError('Falta Java en tu Mac: keytool viene con él') : new DefinitionError(`keytool no pudo crear la llave: ${(stderr || stdout).trim().split('\n')[0]}`)) : resolve()),
      );
    });
    fs.chmodSync(store, 0o600);
    // First under another name, so there is never a key without its password.
    writeFile(properties, `# La llave de subida de ${android}. Guarda este archivo y el .p12 en tu gestor de contraseñas.\nstoreFile=${store}\nstorePassword=${password}\nkeyAlias=upload\nkeyPassword=${password}\n`);
  } catch (error) {
    if (!fs.existsSync(properties)) fs.rmSync(store, { force: true });
    throw error;
  }
  return { path: tilde(properties), created: true };
}
