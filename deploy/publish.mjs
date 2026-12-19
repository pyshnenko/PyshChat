// Run on the server: node publish.mjs <staging directory> <nginx directory>
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const [source, destination] = process.argv.slice(2);
assert(
  source && destination && resolve(source) !== resolve(destination),
  'Usage: node publish.mjs <staging directory> <nginx directory>',
);
const raw = await readFile(resolve(source, 'version.json'));
assert(raw.length <= 32768);
const release = JSON.parse(raw.toString('utf8'));
const { version, versionCode, sha256, size, changes } = release;
assert(
  typeof version === 'string' &&
    /^\d+\.\d+\.\d+$/.test(version) &&
    version.length <= 32,
);
assert(
  Number.isSafeInteger(versionCode) &&
    versionCode > 0 &&
    versionCode <= 2100000000,
);
assert(Number.isSafeInteger(size) && size > 0 && size <= 268435456);
assert(
  Array.isArray(changes) &&
    changes.length <= 12 &&
    changes.every(
      line => typeof line === 'string' && line.trim() && line.length <= 180,
    ),
);
const file = 'PyshChat-' + version + '.apk';
const target = resolve(destination, file);
const manifest = resolve(destination, 'version.json');
const id = randomUUID();
const temp = resolve(destination, '.' + id + '.part');
const tempJson = temp + '.json';
const optional = async p =>
  readFile(p, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
const hash = async path => {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
};
await mkdir(destination, { recursive: true });
const lock = resolve(destination, '.publish.lock');
await writeFile(lock, id, { flag: 'wx' });
try {
  const previous = JSON.parse(await optional(manifest));
  if (previous)
    assert(
      previous.versionCode < versionCode ||
        (previous.versionCode === versionCode &&
          previous.version === version &&
          previous.sha256 === sha256),
      'Refusing downgrade or replacement of a published version',
    );
  await copyFile(resolve(source, file), temp);
  assert.equal((await stat(temp)).size, size);
  assert.equal(await hash(temp), sha256, 'APK checksum mismatch');
  const existing = await hash(target).catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return null;
  });
  if (existing)
    assert.equal(
      existing,
      sha256,
      'APK already published with another checksum',
    );
  else await rename(temp, target);
  await writeFile(tempJson, raw);
  await rename(tempJson, manifest);
  console.log('Published', file, sha256);
} finally {
  for (const p of [temp, tempJson, lock])
    await unlink(p).catch(e => {
      if (e.code !== 'ENOENT') throw e;
    });
}
