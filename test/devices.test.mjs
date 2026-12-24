// The iPhones that this Mac knows, asked to a stand-in for the program of Xcode that has the list. Their names are written
// by whoever has them, so some try to be something else.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { devicesOf } from '../agent/devices.mjs';

const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-devices-')));
const [tools, developer, temporary] = ['tools', 'Xcode', 'tmp'].map((name) => path.join(box, name));
for (const folder of [tools, temporary, path.join(developer, 'Platforms/iPhoneOS.platform/usr/standalone')]) fs.mkdirSync(folder, { recursive: true });
process.env.TMPDIR = temporary;
after(() => fs.rmSync(box, { recursive: true, force: true }));

const env = { ...process.env, PATH: `${tools}:${path.dirname(process.execPath)}` };
/** What the program does with the file where the list goes. It writes down how it was called. */
function xcrun(work) {
  fs.writeFileSync(path.join(tools, 'xcrun'), `#!/usr/bin/env node\nconst fs = require('node:fs');\nconst args = process.argv.slice(2);\nfs.writeFileSync(${JSON.stringify(path.join(box, 'asked.json'))}, JSON.stringify({ args, developer: process.env.DEVELOPER_DIR }));\nconst file = args[args.indexOf('--json-output') + 1];\n${work}\n`, { mode: 0o755 });
}
const answers = (devices) => xcrun(`fs.writeFileSync(file, ${JSON.stringify(JSON.stringify({ info: { outcome: 'success' }, result: { devices } }))});\nconsole.log('Name   Hostname   State');`);
const ask = () => devicesOf({ env, developer });

const NEW = '00008150-001A2B3C4D5E6F70';
const OLD = '0123456789abcdef0123456789abcdef01234567';
/** One as it is now, and one as an older Xcode says it. */
const device = (name, udid, { state = 'connected', hardware = {}, ...more } = {}) => ({ identifier: 'ACC5B0E4-0000-4000-8000-000000000000', properties: { hardware: { deviceType: 'iPhone', platform: 'iOS', productType: 'iPhone18,1', marketingName: 'iPhone 17 Pro', udid, ...hardware }, connection: { pairingState: 'paired', state }, state: { name } }, ...more });
const before = (name, udid, tunnelState, hardware) => ({ hardwareProperties: { deviceType: 'iPad', udid, ...hardware }, connectionProperties: { tunnelState }, deviceProperties: { name } });

test('the real ones, first the ones that are connected, whichever Xcode says it', async () => {
  const table = new DatabaseSync(path.join(developer, 'Platforms/iPhoneOS.platform/usr/standalone/device_traits.db'));
  table.exec("CREATE TABLE Devices (ProductType TEXT, ProductDescription TEXT); INSERT INTO Devices VALUES ('iPad14,1', 'iPad mini (6th generation)')");
  table.close();
  answers([
    before('Zoe', OLD, 'unavailable', { productType: 'iPad14,1' }), before('Another iPad', '00008130-000000000000000A', 'unavailable', { productType: 'iPad99,9' }), device('Ana’s iPhone', NEW), before('Bruno', '00008130-000000000000000B', 'disconnected', { deviceType: 'iPhone', marketingName: 'iPhone 16' }),
    // A simulator needs no account, and the others don't install apps for an iPhone.
    device('iPhone 18 Pro', NEW, { hardware: { reality: 'simulated' } }), device('iPhone Duo', NEW, { visibilityClass: 'simulators' }), device('Watch', '00008310-000000000000000C', { hardware: { deviceType: 'appleWatch' } }),
  ]);
  assert.deepEqual(await ask(), [
    { name: 'Ana’s iPhone', model: 'iPhone 17 Pro', udid: NEW, connected: true }, { name: 'Bruno', model: 'iPhone 16', udid: '00008130-000000000000000B', connected: true },
    { name: 'Another iPad', model: 'iPad', udid: '00008130-000000000000000A', connected: false }, { name: 'Zoe', model: 'iPad mini (6th generation)', udid: OLD, connected: false },
  ], 'the ones that are away say their model only by its code: Xcode has the names in a table');
  const { args, developer: used } = JSON.parse(fs.readFileSync(path.join(box, 'asked.json'), 'utf8'));
  assert.deepEqual([args.slice(0, 3), used], [['devicectl', 'list', 'devices'], developer], 'it only reads, and from the Xcode that was found');
  assert.deepEqual(fs.readdirSync(temporary), [], 'and leaves nothing behind');
});

test('a name that tries to be something else is only a name, and a number that is not one is out', async () => {
  answers([
    device('\u202eenohPi s\u2019anA\u202c', NEW), device('Two\nlines\u0000 and\u001b[31m color', OLD), device('  ', '00008130-000000000000000D'), device('<img src=x onerror=alert(1)>', '00008130-000000000000000E'), device(`${'x'.repeat(49)}🚀 more`, '00008130-000000000000000F'),
    device({ toString: 'no' }, '00008130-00000000000000A0'), device('Not a text', { toString: 'no' }), device('Not a number', '$(rm -rf ~)'), device('Two', `${NEW}\n${NEW}`), device('Nothing'), null, 'text', {}, { properties: null }, { properties: { hardware: 7 } },
  ]);
  const found = await ask();
  assert.deepEqual(found.map((one) => one.name).sort(), ['<img src=x onerror=alert(1)>', 'Two lines and [31m color', 'enohPi s’anA', 'iPhone', 'iPhone', 'x'.repeat(49)]);
  for (const { name, udid } of found) assert.ok(name.length <= 50 && !/\p{C}/u.test(name) && /^[0-9a-f-]{25,40}$/i.test(udid), name);
});

test('without an answer there are none, and it says nothing else', async () => {
  for (const work of ["fs.writeFileSync(file, 'not JSON');", 'process.exit(72);', `fs.writeFileSync(file, '{"result":{"devices":"none"}}');`, "fs.writeFileSync(file, 'null');", `require('node:fs').symlinkSync('/dev/zero', file);`]) {
    xcrun(work);
    assert.deepEqual(await ask(), [], work);
  }
  fs.rmSync(path.join(tools, 'xcrun'));
  assert.deepEqual(await ask(), [], 'nor without the program');
  assert.deepEqual(fs.readdirSync(temporary), []);
});
