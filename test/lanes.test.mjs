import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ES } from '../shared/es.mjs';
import { PRESETS } from '../shared/phases.mjs';
import { RECIPES } from '../shared/recipes.mjs';

const ruby = [process.env.RUBY, '/opt/homebrew/opt/ruby/bin/ruby', 'ruby'].find((one) => one && spawnSync(one, ['-e', 'exit(RUBY_VERSION >= "2.6")']).status === 0);
const fastfile = fs.readFileSync(path.join(import.meta.dirname, '../recipes/fastlane/Fastfile'), 'utf8');
const LATER = Object.entries(RECIPES).filter(([, recipe]) => recipe.later && !recipe.listing);

test('the lanes that go to everyone look first, and say what happened or what to do', { skip: ruby ? false : 'there is no Ruby here' }, () => {
  const { stdout, stderr, status } = spawnSync(ruby, [path.join(import.meta.dirname, 'lanes.rb')], { encoding: 'utf8' });
  assert.equal(status, 0, stdout + stderr);
  assert.doesNotMatch(stdout, /^not ok/m);
  assert.ok(stdout.match(/^ok /gm).length >= 150, stdout);
});

test('each lane is there, and its steps are the ones that it prints, in both languages', () => {
  assert.equal(LATER.length, 5);
  for (const [id, { lane: [platform, lane], phases }] of LATER) {
    const body = new RegExp(`\\nplatform :${platform} do(?:(?!\\nplatform ).)*?\\n  lane :${lane} do(.*?)\\n  end\\n`, 's').exec(fastfile)?.[1];
    assert.ok(body, `${id} has its lane`);
    const said = [...body.matchAll(/heading\("([^"]+)", "([^"]+)"\)/g)].map(([, ...texts]) => texts.join(' / '));
    const [, ...steps] = PRESETS[phases];
    assert.deepEqual([...new Set(said)], steps.map(([label]) => `${label} / ${ES[label]}`), id);
    for (const [label, expression] of steps) for (const text of [label, ES[label]]) assert.match(`[10:12:04]: ── ${text}`, expression, id);
  }
});

test('a permission of Play Console is called as there, wherever it is said', () => {
  // https://support.google.com/googleplay/android-developer/answer/9844686, and the same page with ?hl=es-419
  const NAMES = {
    'Release apps to testing tracks': 'Lanzar apps para segmentos de prueba', 'Manage store presence': 'Administrar la presencia en Play Store',
    'Release to production, exclude devices, and use Play App Signing': 'Lanzar a producción, excluir dispositivos y usar la firma de apps de Play',
  };
  const lanes = ['Fastfile', 'Listing'].map((name) => fs.readFileSync(path.join(import.meta.dirname, '../recipes/fastlane', name), 'utf8')).join('\n');
  const times = (text, name) => text.split(name).length - 1;
  for (const [english, spanish] of Object.entries(NAMES)) {
    for (const [text, said] of Object.entries(ES)) if (text.includes(english)) assert.ok(said.includes(spanish), said);
    assert.ok(times(lanes, english) > 0 && times(lanes, english) === times(lanes, spanish), `the lanes say “${english}” ${times(lanes, english)} times, and «${spanish}» ${times(lanes, spanish)}`);
  }
});

test('what a lane tells somebody to press is called like that in the panel', () => {
  const labels = Object.values(RECIPES).flatMap((recipe) => [recipe.label, ...recipe.inputs.flatMap((input) => input.options ?? []).map((option) => option.label)]);
  for (const name of ['TestFlight', 'Signed iOS app', 'Staged release on Google Play', 'App Store release', 'Everyone', 'Nobody else']) {
    assert.ok(labels.includes(name), `“${name}” is in no action`);
    for (const said of [`'${name}'`, `«${ES[name] ?? name}»`]) assert.ok(fastfile.includes(said), `no lane says ${said}`);
  }
});
