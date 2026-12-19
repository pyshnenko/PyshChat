import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(new URL('./PyshChat', import.meta.url))) {
  console.error('Папка PyshChat уже существует. Проверь её содержимое перед продолжением.');
  process.exit(1);
}
const windows = process.platform === 'win32';
const args = ['--yes', '@react-native-community/cli@latest', 'init', 'PyshChat', '--skip-git-init'];
const result = spawnSync(windows ? 'cmd.exe' : 'npx',
  windows ? ['/d', '/c', 'npx.cmd', ...args] : args,
  { cwd, stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
