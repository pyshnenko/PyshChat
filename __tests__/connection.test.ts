import { idleDelay, rediscover, retry } from '../src/connection';
import { RoomServer } from '../src/server';

const peer = 'a'.repeat(64);
const ownerId = 'b'.repeat(64);
const attempt = '01234567-1234-4321-8765-0123456789ab';
const join = { op: 'JOIN', attempt, v: 1, name: 'B' };
const sync = { op: 'SYNC', attempt, v: 1, after: 0 };
test('retry is immediate once, jittered and capped; key errors stop', () => {
  expect([0, 1, 2, 3, 4, 5, 99].map(n => retry(false, n, 0.5).delay)).toEqual([
    0, 1000, 2000, 5000, 10000, 30000, 30000,
  ]);
  expect(retry(false, 9, 1).delay).toBe(30000);
  expect(retry(false, 2, 0).delay).toBeLessThan(2000);
  expect(retry(true, 1)).toMatchObject({ stop: true, phase: 'securityError' });
  expect([0, 4, 10, 100].map(n => idleDelay(n))).toEqual([
    650, 1500, 3000, 3000,
  ]);
});
test('only negotiated links use a 20s heartbeat and extended presence lease', () => {
  expect(idleDelay(10, true)).toBe(20000);
  for (const events of [false, true]) {
    const host = new RoomServer();
    host.handle(peer, join, 'code', true, 0);
    host.handle(peer, { ...sync, events }, 'code', true, 1);
    expect(host.members(21001)[0].online).toBe(events);
    expect(host.members(36001)[0].online).toBe(false);
  }
});
test('NSD matches both identifiers, not titles, and skips invalid addresses', () => {
  const old = { roomId: attempt, ownerId, host: '192.168.0.1', port: 48573 };
  const moved = { ...old, host: '192.168.0.2', port: 49617 };
  const rooms = [
    old,
    { ...moved, ownerId: peer },
    { ...moved, roomId: attempt.replace('0', '1') },
    { ...moved, host: '8.8.8.8' },
    null,
  ];
  expect(rediscover({ ...old, rooms })).toEqual({});
  expect(rediscover({ ...old, rooms: [...rooms, moved] })).toEqual({
    address: moved.host,
    port: moved.port,
  });
});
test('restored grants require JOIN, same key and same attempt', () => {
  const host = new RoomServer();
  host.handle(peer, join, 'code', false);
  host.decide(peer, attempt, true, false);
  const restored = new RoomServer(JSON.parse(JSON.stringify(host.snapshot())));
  expect(() => restored.handle(peer, sync, 'code', false)).toThrow();
  expect(restored.handle(ownerId, join, 'code', false)).toMatchObject({
    reply: { state: 'pending' },
  });
  expect(restored.handle(peer, join, 'code', false)).toMatchObject({
    reply: { state: 'ok', remember: false },
  });
  expect(restored.handle(peer, sync, 'code', false)).toMatchObject({
    op: 'SYNC',
  });
  expect(
    restored.handle(
      peer,
      { ...join, attempt: attempt.replace('0', '1') },
      'code',
      false,
    ),
  ).toMatchObject({ reply: { state: 'pending' } });
});
test('restoring the host cannot undo removal even with a remembered key', () => {
  const host = new RoomServer();
  host.handle(peer, join, 'code', true);
  host.remove(peer);
  const restored = new RoomServer(host.snapshot());
  expect(restored.handle(peer, join, 'code', true)).toMatchObject({
    op: 'REMOVED',
  });
  expect(
    restored.handle(
      peer,
      { ...join, attempt: attempt.replace('0', '1') },
      'code',
      true,
    ),
  ).toMatchObject({ reply: { state: 'pending' } });
  expect(restored.handle(peer, sync, 'code', true)).toMatchObject({
    op: 'REMOVED',
  });
  expect(() =>
    restored.handle(
      peer,
      { ...sync, attempt: attempt.replace('0', '1') },
      'code',
      true,
    ),
  ).toThrow();
});
