import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const windows = process.platform === 'win32';
execFileSync(
  windows ? 'cmd.exe' : './gradlew',
  windows
    ? [
        '/d',
        '/c',
        'gradlew.bat :app:assembleRelease -Prustore=false --max-workers=4 --console=plain',
      ]
    : [
        ':app:assembleRelease',
        '-Prustore=false',
        '--max-workers=4',
        '--console=plain',
      ],
  { cwd: 'android', stdio: 'inherit' },
);

const dir = 'android/app/build/outputs/apk/release';
const json = async path =>
  JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const metadata = await json(dir + '/output-metadata.json');
const { version } = await json('package.json');
assert.equal(metadata.applicationId, 'com.pyshchat');
assert.equal(metadata.elements.length, 1);
const [{ versionCode, versionName, outputFile }] = metadata.elements;
assert.equal(versionName, version);
assert.equal(outputFile, 'app-release-unsigned.apk');
assert.match(version, /^\d+\.\d+\.\d+$/);
const changes = await json('deploy/changes.json');
assert(
  Array.isArray(changes) &&
    changes.length <= 12 &&
    changes.every(x => typeof x === 'string' && x.trim() && x.length <= 180),
);
const folder = resolve('releases', version);
await mkdir(folder, { recursive: true });
const filename = 'PyshChat-' + version + '.apk';
const apk = resolve(folder, filename);
await copyFile(
  'android/app/build/outputs/signed/app-release.apk',
  apk,
  constants.COPYFILE_EXCL,
);
const size = (await stat(apk)).size;
assert(size > 0 && size <= 268435456);
const hash = createHash('sha256');
for await (const part of createReadStream(apk)) hash.update(part);
const sha256 = hash.digest('hex');
const manifest = { version, versionCode, size, sha256, changes };
await writeFile(
  folder + '/version.json.tmp',
  JSON.stringify(manifest, null, 2) + '\n',
);
await rename(folder + '/version.json.tmp', folder + '/version.json');
console.log(apk, manifest);
