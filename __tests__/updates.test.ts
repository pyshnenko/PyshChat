import { checkDue, download, latest, parseRelease } from '../src/updates';
const manifest = {
  version: '0.1.2',
  versionCode: 4,
  size: 1234,
  sha256: 'a'.repeat(64),
  changes: ['Обновление'],
};
const raw = JSON.stringify(manifest);
test('daily checks tolerate clock rollback', () => {
  expect(checkDue(1, 86400000)).toBe(false);
  expect(checkDue(1, 86400001)).toBe(true);
  expect(checkDue(2, 1)).toBe(true);
});
test('prefer primary, reject server supplied download URLs', async () => {
  const read = jest.fn(async () =>
    JSON.stringify({ ...manifest, url: 'http://example.invalid/other.apk' }),
  );
  expect(await latest(read)).toEqual({ release: manifest, mirror: 0 });
  expect(read).toHaveBeenCalledTimes(1);
});
test('invalid or unavailable primary falls back to the mirror', async () => {
  for (const problem of ['<html>404</html>', null]) {
    const response = await latest(async i => {
      if (i === 1) return raw;
      if (problem === null) throw Error('offline');
      return problem;
    });
    expect(response).toEqual({ mirror: 1, release: manifest });
  }
  await expect(latest(async () => '')).rejects.toThrow();
});
test('retry an APK using identical expected metadata, fail closed if both fail', async () => {
  const save = jest.fn(async (mirror: number, expected: typeof manifest) => {
    expect(expected).toEqual(manifest);
    if (mirror === 1) throw Error('bad hash');
  });
  await download(manifest, 1, save);
  expect(save.mock.calls.map(([i]) => i)).toEqual([1, 0]);
  await expect(
    download(manifest, 0, async () => {
      throw Error('bad hash');
    }),
  ).rejects.toThrow('bad hash');
});
test('reject oversized, malformed or unsafe releases', () => {
  for (const bad of [
    { version: '../file' },
    { versionCode: 2.2 },
    { size: 0 },
    { size: 268435457 },
    { sha256: 'bad' },
    { changes: [{}] },
  ]) {
    expect(() =>
      parseRelease(JSON.stringify({ ...manifest, ...bad })),
    ).toThrow();
  }
});
