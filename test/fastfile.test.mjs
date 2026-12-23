import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ruby = [process.env.RUBY, '/opt/homebrew/opt/ruby/bin/ruby', 'ruby'].find((one) => one && spawnSync(one, ['-e', 'exit(RUBY_VERSION >= "2.6")']).status === 0);

test('the lanes take nothing away from the project', { skip: ruby ? false : 'there is no Ruby here' }, () => {
  const { stdout, stderr, status } = spawnSync(ruby, [path.join(import.meta.dirname, 'fastfile.rb')], { encoding: 'utf8' });
  assert.equal(status, 0, stdout + stderr);
  assert.doesNotMatch(stdout, /^not ok/m);
  assert.ok(stdout.match(/^ok /gm).length >= 23, stdout);
});
