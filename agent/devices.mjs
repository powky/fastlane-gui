// The iPhones and iPads that this Mac knows, so that nobody has to look for a UDID to register one: the ones that were
// connected to it at some point, also when they are far away now. Only Xcode has that list.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readText } from './files.mjs';

/** The one of a real device. An old one has 40 letters and numbers. */
const UDID = /^(?:[0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i;
const LONGEST_NAME = 50;
const PATIENCE = 15;

/**
 * [{ name, model, udid, connected }], first the ones that are connected. `developer` is the folder of the Xcode to ask.
 * When it doesn't answer there are none: whoever asks can still write it by hand.
 */
export async function devicesOf({ env = process.env, developer }) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-'));
  try {
    const file = path.join(folder, 'devices.json');
    // What it prints is for people, and changes from one version to the next: the list for programs goes to a file.
    const args = ['devicectl', 'list', 'devices', '--timeout', String(PATIENCE), '--json-output', file];
    await new Promise((resolve) => execFile('xcrun', args, { cwd: folder, env: { ...env, DEVELOPER_DIR: developer }, timeout: (PATIENCE + 5) * 1000 }, resolve));
    const found = JSON.parse(readText(file) ?? '{}').result?.devices;
    if (!Array.isArray(found)) return [];
    const models = await modelsIn(developer);
    return found.map((one) => deviceFrom(one, models)).filter(Boolean).sort((a, b) => b.connected - a.connected || a.name.localeCompare(b.name));
  } catch {
    return [];
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** One of the list, or null when it isn't a real iPhone or iPad. */
function deviceFrom(one, models) {
  // Xcode is moving everything to `properties`, and an older one only has the names of before.
  const { hardware = one?.hardwareProperties, connection = one?.connectionProperties, state = one?.deviceProperties } = one?.properties ?? {};
  const kind = hardware?.deviceType;
  const simulated = hardware?.reality === 'simulated' || one?.visibilityClass === 'simulators';
  if (!['iPhone', 'iPad'].includes(kind) || simulated || typeof hardware.udid !== 'string' || !UDID.test(hardware.udid)) return null;
  return {
    // Its name is written by whoever has it, and can have anything.
    name: tidy(state?.name) || kind, model: tidy(hardware.marketingName ?? models.get(hardware.productType)) || kind, udid: hardware.udid,
    connected: Boolean(connection) && (connection.state ?? connection.tunnelState) !== 'unavailable',
  };
}

/** A name in one line, without the characters that nobody sees or that turn around the ones next to them, nor half an emoji. */
const tidy = (name) => (typeof name === 'string' ? name : '').replace(/\p{C}+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, LONGEST_NAME).replace(/[\ud800-\udbff]$/, '').trim();

/** What people call each model. Xcode only says it in the list for the ones that are connected, and has the rest in a table. */
async function modelsIn(developer) {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const table = new DatabaseSync(path.join(developer, 'Platforms/iPhoneOS.platform/usr/standalone/device_traits.db'), { readOnly: true });
    try {
      return new Map(table.prepare('SELECT ProductType AS type, ProductDescription AS name FROM Devices').all().map(({ type, name }) => [type, name]));
    } finally {
      table.close();
    }
  } catch {
    return new Map(); // It is a thing of Xcode, and the next one can have it another way.
  }
}
