import { parseAddress, formatSize } from '../address';
test('manual endpoint', () => {
  expect(parseAddress('a.local')).toEqual({ host: 'a.local', port: 48573 });
  expect(parseAddress('192.168.1.1:49152')?.port).toBe(49152);
  expect(parseAddress('host:65536')).toBeNull();
  expect(parseAddress('host/path')).toBeNull();
});
test('video size', () =>
  expect(formatSize(500 * 1024 * 1024)).toBe('500.0 МБ'));
