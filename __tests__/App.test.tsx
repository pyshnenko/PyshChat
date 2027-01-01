import { parseAddress, formatSize } from '../address';
import { initialScreen } from '../src/profile';

test('first launch offers the guide until it is skipped or completed', () => {
  expect(initialScreen({})).toBe('guide');
  expect(initialScreen({ guideDone: false })).toBe('guide');
  expect(initialScreen({ guideDone: true })).toBe('name');
});

test('an existing profile goes directly to the lobby after an upgrade', () => {
  const profile = { name: 'Анна', login: 'anna' };
  expect(initialScreen({ profile })).toBe('rooms');
  expect(initialScreen({ profile, guideDone: false })).toBe('rooms');
  expect(initialScreen({ profile, guideDone: true })).toBe('rooms');
});

test('manual endpoint', () => {
  expect(parseAddress('a.local')).toEqual({ host: 'a.local', port: 48573 });
  expect(parseAddress('192.168.1.1:49152')?.port).toBe(49152);
  expect(parseAddress('host:65536')).toBeNull();
  expect(parseAddress('host/path')).toBeNull();
});
test('video size', () =>
  expect(formatSize(500 * 1024 * 1024)).toBe('500.0 МБ'));
