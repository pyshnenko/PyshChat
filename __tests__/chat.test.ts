import { RoomServer } from '../src/server';
import { incoming, nextBatch } from '../src/client';
import { delivery, mediaType } from '../src/chat';
const peer = 'b'.repeat(64);
const attempt = '01234567-1234-4321-8765-0123456789ab';
test('only admitted other devices advance delivery and read cursors', () => {
  const server = new RoomServer();
  server.handle(peer, { v: 1, attempt, op: 'JOIN', name: 'Bob' }, 'abc', false);
  expect(server.members()).toHaveLength(0);
  server.decide(peer, attempt, true, false);
  const sync = (after: number, read: number) =>
    server.handle(
      peer,
      { v: 1, attempt, op: 'SYNC', after, read },
      'abc',
      false,
      1000,
      7,
    );
  expect(delivery(0, 'owner', server.members())).toBe('В очереди');
  expect(delivery(7, 'owner', server.members())).toBe('Отправлено');
  sync(7, 4);
  expect(delivery(7, 'owner', server.members())).toBe('Получено');
  expect(() => sync(7, 8)).toThrow();
  expect(() => sync(8, 7)).toThrow();
  sync(7, 7);
  sync(6, 0);
  expect(delivery(7, 'owner', server.members())).toBe('Прочитано');
  expect(delivery(7, peer, server.members())).toBe('Отправлено');
  expect(server.members(12000)[0].online).toBe(false);
  server.revoke(peer);
  expect(server.members()).toHaveLength(0);
});
test('room roster and receipts travel on idle sync, without a new message', () => {
  const room = {
    title: 'Комната',
    members: [{ id: peer, name: 'Bob', received: 10, read: 7, online: true }],
  };
  expect(incoming({ v: 1, room })).toMatchObject({ room, delay: 650 });
  expect(
    nextBatch({ queue: [], attempt, after: 10, read: 7 }).request.read,
  ).toBe(7);
  expect(() =>
    incoming({
      v: 1,
      room: { ...room, members: [{ ...room.members[0], read: 11 }] },
    }),
  ).toThrow();
});
test('only complete local attachments have inline previews', () => {
  const photo = {
    text: 'photo.JPG',
    ready: true,
    uri: 'file:///private/asset',
  };
  expect(mediaType(photo)).toBe('image');
  expect(mediaType({ ...photo, text: 'clip.mp4' })).toBe('video');
  expect(mediaType({ ...photo, ready: false })).toBeUndefined();
  expect(
    mediaType({ ...photo, uri: 'https://example.org/clip' }),
  ).toBeUndefined();
  expect(mediaType({ ...photo, text: 'file.pdf' })).toBeUndefined();
});
