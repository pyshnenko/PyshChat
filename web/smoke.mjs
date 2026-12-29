// Run against an extracted Windows distribution, without an Android device.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { once } from 'node:events';

const cwd = resolve(process.argv[2]);
const child = spawn(resolve(cwd, 'node.exe'), ['web/server.js'], {
  cwd,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'inherit'],
});
try {
  const [line] = await once(child.stdout, 'data', {
    signal: AbortSignal.timeout(15000),
  });
  const url = new URL(line.toString().trim());
  assert.equal(url.hostname, '127.0.0.1');
  const headers = { origin: url.origin, 'x-session': url.hash.slice(1) };
  const post = (path, data = {}, auth = headers) =>
    fetch(url.origin + '/' + path, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify(data),
    });
  assert.match(await (await fetch(url.origin)).text(), /Pysh Chat Web/);
  assert.equal((await post('state', {}, {})).status, 400);
  assert.equal(
    (await post('state', {}, { ...headers, origin: 'https://example.org' }))
      .status,
    400,
  );
  assert.equal(
    (await post('state', {}, { ...headers, 'x-session': 'invalid' })).status,
    400,
  );
  assert.deepEqual(await (await post('state')).json(), {});
  for (const address of [
    'example.org',
    '192.168.1.1:0',
    '8.8.8.8',
    '192.168.1.1:65536',
    '{}',
  ]) {
    assert.equal((await post('join', { name: 'test', address })).status, 400);
  }
  for (const path of ['send', 'upload', 'download'])
    assert.equal((await post(path, { text: 'test' })).status, 400);
  console.log(
    'Web package: loopback, origin, session, input and access checks passed',
  );
} finally {
  child.kill();
}
