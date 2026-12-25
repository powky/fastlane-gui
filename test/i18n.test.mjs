import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ES } from '../shared/es.mjs';
import { LANGUAGES, pickLanguage, setLanguage, t } from '../shared/i18n.mjs';
import { HELP } from '../cli/help.mjs';
import { isText, leftOver, missing, stringsIn, textsOf } from './texts.mjs';

test('every text has its Spanish, and es.mjs has none left over', () => {
  const texts = textsOf();
  assert.ok(texts.size > 1000, 'it looks at all the code');
  assert.deepEqual(missing(texts).map(([text, files]) => `${text}  ‹${files[0]}›`), []);
  assert.deepEqual(leftOver(texts), []);
});

test('a translation has the same data as its text', () => {
  const data = (text) => [...text.matchAll(/\{\d\}/g)].map(([one]) => one).sort();
  for (const [from, to] of Object.entries(ES)) assert.deepEqual([...new Set(data(to))], [...new Set(data(from))], from);
});

test('the texts come out of the code with their data in place', () => {
  const source = "const a = 'Add an app'; const re = /it's \"not\" a text/g; // 'a comment'\nh('p', { class: 'card list', title: \"It's here\" }, `Can't find ${file ? `“${file}”` : 'the file'} on ${mac}`);";
  assert.deepEqual(stringsIn(source), ['Add an app', 'p', "It's here", '“{0}”', 'the file', "Can't find {0} on {1}"]);
  for (const text of ['Add an app', 'Saved', "couldn't resume {0}: {1}"]) assert.equal(isText(text), true, text);
  for (const text of ['app-icon', 'application/json', '/api/runs/{0}', 'SELECT * FROM runs', 'X-Icon', 'expo.version']) assert.equal(isText(text), false, text);
});

test('a text is translated whole, with its data inside, and what is not ours stays as it is', () => {
  setLanguage('es');
  assert.equal(t('Add an app'), 'Agregar app');
  assert.equal(t("Can't find ~/keys/play.json on your Mac"), 'No encuentro ~/keys/play.json en tu Mac');
  assert.equal(t('My Saved App'), 'My Saved App');
  assert.equal(t('0.2.0 (3)'), '0.2.0 (3)');
  // Both «used {0}» and «{0}min ago» look like it, and only one of them is what it says.
  assert.deepEqual(['5min ago', 'used 5min ago', 'seen 12min ago', 'used just now'].map(t), ['hace 5min', 'usado hace 5min', 'visto hace 12min', 'usado hace un momento']);
  setLanguage('en');
  assert.equal(t('Add an app'), 'Add an app');
  setLanguage('fr');
  assert.equal(t('Add an app'), 'Add an app', 'a language we do not have is English');
});

test('the language is the first one of the person that we have', () => {
  assert.equal(pickLanguage(['fr-FR', 'es-DO', 'en']), 'es');
  assert.equal(pickLanguage(['es_DO.UTF-8']), 'es');
  assert.equal(pickLanguage(['de']), 'en');
  assert.equal(pickLanguage([]), 'en');
});

test('an hour at the end of a sentence has one period, and not two', () => {
  setLanguage('es');
  assert.equal(t('It works once, until 2:48\u00a0p.\u00a0m.. Whoever points a camera at it gets in: don\'t show it to anybody else.'), 'Sirve una vez, hasta las 2:48\u00a0p.\u00a0m. Entra quien le apunte con la cámara: no se lo enseñes a nadie más.');
  assert.equal(t('Somebody came by there today at 9:05\u00a0a.\u00a0m..'), 'Alguien pasó por ahí hoy a las 9:05\u00a0a.\u00a0m.');
  setLanguage('en');
});

test('the help of the command names the same things in every language', () => {
  const names = (text) => [...new Set(text.match(/fastlane-gui [a-z-]+|--[a-z-]+/g))].sort();
  for (const language of Object.keys(LANGUAGES)) assert.deepEqual(names(HELP[language]), names(HELP.en), language);
});

test('the lanes say everything in both languages, and without curly quotes', () => {
  const fastfile = fs.readFileSync(path.join(import.meta.dirname, '../recipes/fastlane/Fastfile'), 'utf8');
  assert.doesNotMatch(fastfile, /[“”‘’‛]/, 'fastlane turns them into straight ones, and the file breaks');
  for (const [line] of fastfile.matchAll(/^.*\b(?:user_error|success|important)!?\((?!say\().*$/gm)) assert.match(line, /UI\.(user_error!\(say|success\(row)/, line);
});
