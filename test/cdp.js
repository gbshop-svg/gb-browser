// Le lecteur WebSocket doit donner les mêmes messages quel que soit le découpage réseau.
const assert = require('assert');
const { EventEmitter } = require('events');
const { CDP } = require('../src/main/cdp');
const frame = (s) => {
  const p = Buffer.from(s); let h;
  if (p.length < 126) h = Buffer.from([0x81, p.length]);
  else if (p.length < 65536) { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(p.length, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2); }
  return Buffer.concat([h, p]);
};
const msgs = [10, 125, 126, 5000, 70000, 300000, 3].map((n, i) => JSON.stringify({ method: 'm' + i, params: 'é'.repeat(n) }));
const all = Buffer.concat(msgs.map(frame));
for (const size of [1, 2, 3, 7, 1000, 65536, all.length]) {
  const sock = new EventEmitter(); const c = new CDP(sock); const got = [];
  c.on((m) => got.push(JSON.stringify(m)));
  for (let i = 0; i < all.length; i += size) sock.emit('data', all.subarray(i, i + size));
  assert.deepStrictEqual(got, msgs, 'découpage de ' + size);
}
console.log('CDP OK');
