import { createHash } from 'node:crypto';
import fs from 'node:fs';

/** The SHA-256 of a file, read in pieces. */
export async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** No file that the agent reads from a project is bigger than this. */
export const MAX_TEXT = 16 * 1024 * 1024;

/** The text of a file, or null. A link to a device, which never ends, or something huge isn't one. */
export function readText(file, encoding = 'utf8') {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size < MAX_TEXT ? fs.readFileSync(file, encoding) : null;
  } catch {
    return null;
  }
}
