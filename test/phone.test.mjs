// Getting to the panel from a phone: the code for its camera, and the address where it is.

import test from 'node:test';
import assert from 'node:assert/strict';

import { addressesOf } from '../server/reach.mjs';
import { qr, qrText } from '../shared/qr.mjs';

test('a QR code is the standard one', () => {
  const drawn = (text) => qr(text).map((row) => row.map((dark) => (dark ? '#' : '.')).join(''));
  // The same that other programs make of it, square by square.
  assert.equal(drawn('a').length, 21);
  assert.deepEqual(drawn('a').slice(0, 7).map((row) => [row.slice(0, 7), row.slice(-7)]), ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'].map((row) => [row, row]));
  assert.equal(drawn('http://192.168.1.20:4970').length, 25);
  assert.equal(drawn('x'.repeat(331)).length, 69);
  assert.throws(() => qr('x'.repeat(332)), /too long/);
  assert.equal(qrText('a').split('\n').length, 13);
});

test('the address for a phone is the one of the home network, and never one that a program made up', () => {
  const at = (address, internal = false) => [{ family: 'IPv4', address, internal }, { family: 'IPv6', address: 'fe80::1', internal }];
  assert.deepEqual(addressesOf(4970, { lo0: at('127.0.0.1', true), docker0: at('172.17.0.1'), utun3: at('100.64.0.2'), en0: at('192.168.1.20'), eth9: at('203.0.113.7') }), ['http://192.168.1.20:4970', 'http://203.0.113.7:4970']);
  assert.deepEqual(addressesOf(4970, { lo0: at('127.0.0.1', true) }), []);
});
