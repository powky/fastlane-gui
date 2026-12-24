import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ruby = [process.env.RUBY, '/opt/homebrew/opt/ruby/bin/ruby', 'ruby'].find((one) => one && spawnSync(one, ['-e', 'exit(RUBY_VERSION >= "2.7")']).status === 0);

test('the page of an app goes to each store whole, and touches nothing that did not change', { skip: ruby ? false : 'there is no Ruby here' }, () => {
  const { stdout, stderr, status } = spawnSync(ruby, [path.join(import.meta.dirname, 'listing.rb')], { encoding: 'utf8', timeout: 50_000 });
  assert.equal(status, 0, stdout + stderr);
  assert.doesNotMatch(stdout, /^not ok/m);
  assert.ok(stdout.match(/^ok /gm).length >= 25, stdout);
});

test('its lanes say everything in both languages too, and without curly quotes', () => {
  const lanes = fs.readFileSync(path.join(import.meta.dirname, '../recipes/fastlane/Listing'), 'utf8');
  assert.doesNotMatch(lanes, /[“”‘’‛]/);
  for (const [line] of lanes.matchAll(/^.*\b(?:user_error|success|important)!?\((?!say\().*$/gm)) assert.fail(line);
  for (const [line] of lanes.matchAll(/^.*\blisting_(?:done|part)\((?!english, spanish).*$/gm)) assert.match(line, /\("[^"]+", "[^"]+"\)/, line);
  // The same states as in shared/listing.mjs, which decides what can be changed before anybody writes it.
  const open = /APP_STORE_OPEN = %w\[([^\]]+)\]/.exec(lanes)[1].split(' ');
  assert.equal(open.length, 9);
});
