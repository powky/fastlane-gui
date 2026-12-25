// A DNS server of the tests, only for this computer: it answers what a table says of each name, and remembers what it was asked.

import dgram from 'node:dgram';
import net from 'node:net';

const TYPES = { A: 1, NS: 2, CNAME: 5, AAAA: 28, CAA: 257 };
const labels = (name) => Buffer.concat([...name.split('.').filter(Boolean).map((one) => Buffer.concat([Buffer.from([one.length]), Buffer.from(one)])), Buffer.from([0])]);
const DATA = {
  A: (one) => Buffer.from(one.split('.').map(Number)),
  AAAA: (one) => Buffer.from(one.split(':').flatMap((part) => [parseInt(part, 16) >> 8, parseInt(part, 16) & 255])),
  NS: labels,
  CNAME: labels,
};

/** `table` is { 'example.com': { NS: ['ns1.example.net'], A: ['203.0.113.7'] } }, and it can change meanwhile. */
export async function names(table, port = 0) {
  const asked = [];
  function answer(message) {
    const parts = [];
    let at = 12;
    for (; message[at]; at += message[at] + 1) parts.push(message.toString('latin1', at + 1, at + 1 + message[at]));
    const name = parts.join('.').toLowerCase();
    const type = Object.keys(TYPES).find((one) => TYPES[one] === message.readUInt16BE(at + 1));
    asked.push(`${type} ${name}`);
    const here = table[name];
    // Who decides a name that is another name for a third one says that, whatever it is asked.
    const kind = here?.CNAME ? 'CNAME' : type;
    const answers = (here?.[kind] ?? []).map((one) => {
      const data = DATA[kind](one);
      const head = Buffer.alloc(12);
      head.writeUInt16BE(0xc00c, 0);
      head.writeUInt16BE(TYPES[kind], 2);
      head.writeUInt16BE(1, 4);
      head.writeUInt32BE(1, 6);
      head.writeUInt16BE(data.length, 10);
      return Buffer.concat([head, data]);
    });
    const head = Buffer.alloc(12);
    message.copy(head, 0, 0, 2);
    head.writeUInt16BE(here ? 0x8400 : 0x8403, 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt16BE(answers.length, 6);
    return Buffer.concat([head, message.subarray(12, at + 5), ...answers]);
  }
  const socket = dgram.createSocket('udp4');
  socket.on('message', (message, from) => socket.send(answer(message), from.port, from.address));
  await new Promise((resolve) => socket.bind(port, '127.0.0.1', resolve));
  // Some ask by the other way, with the size in front.
  const server = net.createServer((one) => one.on('error', () => {}).on('data', (data) => {
    const said = answer(data.subarray(2));
    one.end(Buffer.concat([Buffer.from([said.length >> 8, said.length & 255]), said]));
  }));
  await new Promise((resolve) => server.listen(socket.address().port, '127.0.0.1', resolve));
  return { address: `127.0.0.1:${socket.address().port}`, asked, table, close: () => (socket.close(), server.close()) };
}
