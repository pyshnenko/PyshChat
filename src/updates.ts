import { check, fingerprint, integer, record, string } from './protocol';

export function parseRelease(raw: string) {
  const data = record(JSON.parse(raw.replace(/^\uFEFF/, '')));
  const version = string(data.version, 32);
  check(/^\d+\.\d+\.\d+$/.test(version));
  const changes = data.changes ?? [];
  check(Array.isArray(changes) && changes.length <= 12);
  return {
    version,
    versionCode: integer(data.versionCode, 1, 2100000000),
    size: integer(data.size, 1, 268435456),
    sha256: fingerprint(data.sha256),
    changes: changes.map(line => string(line, 180)),
  };
}
export type Release = ReturnType<typeof parseRelease>;
export const checkDue = (last: number, now = Date.now()) =>
  last > now || now - last >= 86400000;

export async function latest(read: (mirror: number) => Promise<string>) {
  try {
    return { release: parseRelease(await read(0)), mirror: 0 };
  } catch {
    return { release: parseRelease(await read(1)), mirror: 1 };
  }
}

export async function download(
  release: Release,
  mirror: number,
  save: (which: number, expected: Release) => Promise<void>,
) {
  try {
    await save(mirror, release);
  } catch {
    // Never substitute the other server's hash, even when its manifest differs.
    await save(1 - mirror, release);
  }
}
