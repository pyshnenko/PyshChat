import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({
  entryPoints: ['browser/sealed.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'node',
});
const { identity, session } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(outputFiles[0].contents).toString('base64')
);
const a = 'a'.repeat(64),
  b = 'b'.repeat(64),
  c = 'c'.repeat(64);
const [alice, bob, other] = await Promise.all([
  identity(),
  identity(),
  identity(),
]);
const remote = { id: a, name: 'Alice', spki: alice.spki };
const sender = await session(alice, a, { id: b, name: 'Bob', spki: bob.spki });
const recipient = await session(bob, b, remote);
const stranger = await session(other, c, remote);
assert.equal(sender.code, recipient.code);
assert.notEqual(sender.code, stranger.code);
const messageId = crypto.randomUUID(),
  id = a + ':' + messageId;
const data = { messageId, text: 'Тест 🔒' };
const box = await sender.pack(data, 'msg:' + id);
const wire = { messageId, sender: a, text: box };
assert.notEqual(box, await sender.pack(data, 'msg:' + id));
await assert.rejects(stranger.read(wire, 'Carol'));
await assert.rejects(
  recipient.read({ ...wire, messageId: crypto.randomUUID() }, 'Bob'),
);
const altered = Buffer.from(box, 'base64');
altered[14] ^= 1;
await assert.rejects(
  recipient.read({ ...wire, text: altered.toString('base64') }, 'Bob'),
);
assert.equal((await recipient.read(wire, 'Bob')).text, data.text);
assert.equal(await recipient.read(wire, 'Bob'), undefined);
const signal = new AbortController().signal;
for (const size of [1, 524288, 524289, 1048576]) {
  const blob = new Blob([new Uint8Array(size).fill(127)]);
  const encrypted = await sender.file(blob, id, size, true, signal);
  assert.equal(encrypted.size, size + 28 * Math.ceil(size / 524288));
  const plain = await recipient.file(encrypted, id, size, false, signal);
  assert.deepEqual(await plain.arrayBuffer(), await blob.arrayBuffer());
  await assert.rejects(
    recipient.file(encrypted.slice(0, -1), id, size, false, signal),
  );
  await assert.rejects(
    recipient.file(encrypted, 'different', size, false, signal),
  );
  if (size === 1048576) {
    const n = encrypted.size / 2;
    await assert.rejects(
      recipient.file(
        new Blob([encrypted.slice(n), encrypted.slice(0, n)]),
        id,
        size,
        false,
        signal,
      ),
    );
  }
}
console.log(
  'Web Crypto: matching codes, authenticated message, replay suppression, file blocks OK',
);
