import { directHost, endpoint, peerRoute } from '../src/direct';
import { RoomServer } from '../src/server';
import { nextBatch, incoming } from '../src/client';

const owner = 'c'.repeat(64);
const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
const attempt = '01234567-1234-4321-8765-0123456789ab';
const join = { op: 'JOIN', v: 1, name: 'test', attempt };
const tunnel = { op: 'TUNNEL', v: 1, attempt, target: b };
test('both peers select the same listener, not a third party', () => {
  expect(directHost(owner, a, b)).toBe(a);
  expect(directHost(owner, b, a)).toBe(a);
  expect(directHost(owner, a, owner)).toBe(owner);
  expect(() => directHost(owner, a, a)).toThrow();
  const target = endpoint({
    address: '192.168.1.7',
    lan: '10.0.2.16',
    port: 40000,
  });
  expect(peerRoute(target, '192.168.1.7').address).toBe('10.0.2.16');
  expect(peerRoute(target, '192.168.1.8').address).toBe('192.168.1.7');
  expect(() => endpoint({ address: 'host.test', port: 443 })).toThrow();
});
test('only admitted peers can switch, with no self, stale or nested tunnels', () => {
  const s = new RoomServer();
  const request = () => s.handle(a, tunnel, '', false, 100);
  expect(request).toThrow();
  s.handle(a, join, '', true, 100);
  s.handle(b, join, '', false, 100);
  expect(request).toThrow();
  s.decide(b, attempt, true, false);
  expect(request()).toEqual({ op: 'TUNNEL', target: b });
  expect(() => s.handle(a, { ...tunnel, target: a }, '', false)).toThrow();
  expect(() => s.handle(a, tunnel, '', false, 10200)).toThrow();
  expect(() => s.handle(a, tunnel, '', false, 100, 0, '', true)).toThrow();
  s.remove(b);
  expect(request).toThrow();
  expect(() =>
    incoming({ v: 1, offers: [{ token: 'bad', peer: b, port: 22 }] }),
  ).toThrow();
});
test('private attachment metadata stays on pair sync; group upload rules unchanged', () => {
  const file = { messageId: attempt, text: 'photo.jpg', size: 42, version: a };
  const batch = { attempt, after: 0, queue: [file] };
  expect(nextBatch(batch).file).toEqual(file);
  const direct = nextBatch({ ...batch, direct: true });
  expect(direct.file).toBeUndefined();
  expect(direct.request.message).toEqual(file);
  const s = new RoomServer();
  s.handle(a, join, '', true);
  const req = { ...direct.request, v: 1 };
  expect(() => s.handle(a, req, '', false)).toThrow();
  expect(s.handle(a, req, '', false, 100, 0, '', true)).toMatchObject({
    message: { sender: a, version: a },
  });
});
