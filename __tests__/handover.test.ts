import { handoverPacket, handoverStep, transferAccess } from '../src/handover';
import { RoomServer } from '../src/server';

const owner = 'a'.repeat(64),
  host = 'b'.repeat(64),
  guest = 'c'.repeat(64);
const attempt = '01234567-1234-4321-8765-0123456789ab';
const next = '12345678-1234-4321-8765-0123456789ab';
const now = 100000;
const join = { v: 1, op: 'JOIN', attempt, name: 'Test' };
test('only the selected, synchronized Android session can advertise the new listener', () => {
  const plan = { target: host, id: next, attempt, latest: 7, phase: 'offer' };
  const req = {
    op: 'SYNC',
    attempt,
    after: 7,
    handover: { id: next, state: 'ready', port: 48573 },
  };
  expect(handoverStep(plan, host, req)).toEqual({
    token: next,
    state: 'ready',
    port: 48573,
  });
  expect(handoverStep(plan, guest, req)).toBeUndefined();
  expect(handoverStep({ ...plan, phase: 'verifying' }, guest, req)).toEqual({
    token: next,
    state: 'ready',
  });
  expect(handoverStep(plan, host, { ...req, attempt: next })).toMatchObject({
    state: 'changed',
  });
  expect(handoverStep(plan, host, { ...req, after: 6 })).toBeUndefined();
  expect(
    handoverStep(plan, host, {
      ...req,
      handover: { id: attempt, state: 'declined' },
    }),
  ).toBeUndefined();
  expect(
    handoverStep(plan, guest, {
      ...req,
      handover: { id: next, state: 'declined' },
    }),
  ).toBeUndefined();
});
function connected(server: RoomServer, peer: string, version = 1) {
  server.handle(peer, join, '1', true, now);
  server.handle(
    peer,
    {
      ...join,
      op: 'SYNC',
      directPort: 1234,
      after: 4,
      events: true,
      handoverVersion: version,
    },
    '1',
    true,
    now,
    4,
    '192.168.1.10',
  );
}
test('a handover grants only current Android sessions, not the new server or its trusted devices', () => {
  const old = new RoomServer();
  connected(old, host);
  connected(old, guest);
  const plan = old.handover(owner, next, host, now);
  expect(plan.address).toBe('192.168.1.10');
  const access = transferAccess(plan.access, owner, host);
  expect(access).toEqual(plan.access);
  const server = new RoomServer(access);
  const state = (peer: string, nonce: string, remember = false) =>
    server.handle(peer, { ...join, attempt: nonce }, '1', remember, now).reply
      ?.state;
  expect(state(owner, next)).toBe('ok');
  expect(state(guest, attempt)).toBe('ok');
  expect(state(guest, next, true)).toBe('pending');
  expect(state('d'.repeat(64), attempt, true)).toBe('pending');
  expect(server.snapshot().delegated).toBe(true);
  expect(server.snapshot().grants[host]).toBeUndefined();
});
test('handover rejects an outdated, unknown, pending, removed or offline participant', () => {
  const server = new RoomServer();
  const plan = () => server.handover(owner, next, host, now);
  expect(plan).toThrow();
  connected(server, host, 0);
  expect(plan).toThrow();
  connected(server, host);
  expect(() => server.handover(owner, next, host, now + 35000)).toThrow();
  server.handle(guest, join, '1', false, now);
  expect(plan).toThrow();
  server.decide(guest, attempt, false, false);
  expect(plan().access.grants[guest]).toBeUndefined();
  server.remove(host);
  expect(plan).toThrow();
});
test('invalid grants cannot be imported or promote the target into the guest list', () => {
  for (const grants of [
    {},
    { [owner]: 'bogus' },
    { [guest]: next },
    { [owner]: attempt, [host]: next },
  ]) {
    expect(() => transferAccess({ grants }, owner, host)).toThrow();
  }
});
test('a redirect needs a specific key, a local address and a valid port', () => {
  const packet = {
    id: next,
    phase: 'switching',
    target: host,
    latest: 42,
    address: '192.168.1.5',
    port: 48573,
  };
  expect(handoverPacket(packet)).toEqual(packet);
  for (const bad of [
    { id: 0 },
    { phase: 'auto' },
    { target: 'invalid' },
    { address: '8.8.8.8' },
    { port: 0 },
    { latest: -1 },
  ]) {
    expect(() => handoverPacket({ ...packet, ...bad })).toThrow();
  }
});
