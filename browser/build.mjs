import { build } from 'esbuild';
import { copyFile, mkdir, appendFile, readFile } from 'node:fs/promises';
const dir = 'android/app/build/generated/browserAssets/browser';
await mkdir(dir, { recursive: true });
await build({
  entryPoints: ['browser/app.tsx'],
  bundle: true,
  minify: true,
  jsx: 'automatic',
  outfile: dir + '/app.js',
  target: 'es2020',
  legalComments: 'inline',
});
await copyFile('browser/index.html', dir + '/index.html');
await copyFile('web/style.css', dir + '/style.css');

await appendFile(dir + '/style.css', await readFile('browser/chat.css'));
