import { RoomServer } from '../src/server';
import { incoming } from '../src/client';

const peer = 'a'.repeat(64),
  attempt = '01234567-1234-4321-8765-0123456789ab';
const member = {
  id: peer,
  name: 'Guest',
  received: 0,
  read: 0,
  online: true,
  noDM: true,
};
const room = { title: 'Room', members: [member] };
test('room restrictions and peer privacy survive SYNC', () => {
  expect(
    incoming({ v: 1, room: { ...room, roomDM: false, fileLimit: 0 } }),
  ).toMatchObject({
    room: { roomDM: false, fileLimit: 0, members: [{ noDM: true }] },
  });
  expect(incoming({ v: 1, room })).toMatchObject({
    room: { roomDM: true, fileLimit: 2 ** 31 },
  });
  for (const fileLimit of [-1, 0.5, 2 ** 31 + 1, '10'])
    expect(() => incoming({ v: 1, room: { ...room, fileLimit } })).toThrow();
});
test('private mode prevents advertising web dialogs without blocking group messages', () => {
  const server = new RoomServer();
  const join = { v: 1, attempt, name: 'Guest', op: 'JOIN' };
  server.handle(peer, join, '123', true);
  const sync = {
    ...join,
    op: 'SYNC',
    after: 0,
    directPort: 48575,
    webDm: true,
    message: { messageId: attempt, text: 'Hello' },
  };
  for (const noDM of [true, false]) {
    expect(
      server.handle(
        peer,
        { ...sync, noDM },
        '123',
        true,
        Date.now(),
        0,
        '192.168.1.2',
      ),
    ).toMatchObject({ message: { text: 'Hello' } });
    const roster = server.members();
    expect(Boolean(roster[0].noDM)).toBe(noDM);
    expect(Boolean(roster[0].webDm)).toBe(!noDM);
  }
});
