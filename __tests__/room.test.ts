import { RoomServer } from '../src/server';
import { incoming, joinResult, nextBatch, retry } from '../src/client';
import { invitation } from '../src/protocol';
const peer = 'a'.repeat(64);
const attempt = '01234567-1234-4321-8765-0123456789ab';
const join = { v: 1, op: 'JOIN', attempt, name: 'B' };
const text = {
  messageId: attempt,
  text: 'Привет',
  sender: 'fake',
  name: 'fake',
};
const sync = { ...join, op: 'SYNC', after: 0, message: text };
const file = { ...text, size: 524288000, version: peer };
test('reactions are bound to the admitted sender; group pins are owner-only', () => {
  const server = new RoomServer();
  const target = 'b'.repeat(64) + ':' + attempt;
  const event = { ...text, interaction: 'reaction', target, text: '👍' };
  const send = (message: object) =>
    server.handle(peer, { ...sync, message }, '123', true);
  expect(() => send(event)).toThrow();
  server.handle(peer, join, '123', true);
  expect(send(event)).toMatchObject({
    message: { sender: peer, interaction: 'reaction', target, deleted: true },
  });
  expect(() => send({ ...event, text: 'invalid' })).toThrow();
  expect(() => send({ ...event, target: 'bad' })).toThrow();
  expect(() => send({ ...event, interaction: 'pin', text: 'on' })).toThrow();
  expect(() => send({ ...event, change: 'delete' })).toThrow();
});
test('a reaction waits for its pending attachment without blocking text', () => {
  const attachment = { ...file, sender: peer };
  const reaction = { interaction: 'reaction', target: peer + ':' + attempt };
  const batch = nextBatch({
    after: 0,
    attempt,
    queue: [attachment, reaction, text],
  });
  expect(batch.request.message).toBe(text);
  expect(batch.file).toBe(attachment);
});
const get = {
  ...join,
  op: 'GET',
  key: peer + ':' + attempt,
  version: peer,
  pos: 32,
};
test('approval is bound to the TLS peer and attempt, for every operation', () => {
  const s = new RoomServer();
  const handle = (req: object) => s.handle(peer, req, '123', false);
  handle(join);
  for (const req of [sync, get, { ...join, op: 'PUT', message: file }])
    expect(() => handle(req)).toThrow();
  s.decide(peer, attempt, false, true);
  expect(handle(join)).toMatchObject({
    reply: { state: 'denied', remember: false },
  });
  expect(() => handle(sync)).toThrow();
  const next = attempt.replace('0', '1');
  handle({ ...join, attempt: next });
  expect(() => s.decide(peer, attempt, true, true)).toThrow();
  s.decide(peer, next, true, false);
  expect(handle({ ...sync, attempt: next })).toMatchObject({
    message: { sender: peer, name: 'B' },
  });
  expect(() => handle(get)).toThrow();
  expect(handle({ ...get, attempt: next })).toMatchObject({ pos: 32 });
  s.revoke(peer);
  expect(() => handle({ ...get, attempt: next })).toThrow();
});
test('remembered peer reconnects; malformed packets fail closed', () => {
  const s = new RoomServer();
  s.handle(peer, join, '123', true);
  expect(s.handle(peer, sync, '123', true)).toMatchObject({ op: 'SYNC' });
  for (const bad of [
    { v: 2 },
    { after: -1 },
    { message: file },
    { message: { ...text, text: 'x'.repeat(3001) } },
  ]) {
    expect(() => s.handle(peer, { ...sync, ...bad }, '123', true)).toThrow();
  }
});
test('send text alongside file and resume from acknowledged cursor', () => {
  expect(nextBatch({ queue: [file, text], after: 17, attempt })).toMatchObject({
    request: { message: text, after: 17 },
    file,
  });
  expect(
    incoming({ v: 1, message: { ...text, sender: peer, row: 18 } }),
  ).toMatchObject({ row: 18 });
  expect(joinResult({ v: 1, state: 'denied' }).stop).toBe(true);
  expect(retry(true).stop).toBe(true);
  expect(retry(false).delay).toBe(0);
  expect(() =>
    invitation({
      v: 1,
      host: '300.1.1.1',
      ownerId: peer,
      port: 1,
      roomId: attempt,
    }),
  ).toThrow();
});

test('removal closes the current attempt and overrides trust in this room', () => {
  const server = new RoomServer();
  const handle = (req: object) => server.handle(peer, req, 'abc', true);
  expect(() => server.remove(peer)).toThrow();
  handle(join);
  expect(server.members()).toHaveLength(1);
  server.remove(peer);
  expect(server.members()).toHaveLength(0);
  for (const req of [
    get,
    { ...join, op: 'PUT', message: file },
    { ...join, op: 'REMOVE' },
  ])
    expect(() => handle(req)).toThrow();
  for (const req of [join, sync])
    expect(handle(req)).toEqual({ op: 'REMOVED', reply: { state: 'removed' } });
  expect(incoming({ v: 1, state: 'removed' })).toMatchObject({
    stop: true,
    admitted: false,
  });
  const next = attempt.replace('0', '1');
  expect(handle({ ...join, attempt: next })).toMatchObject({
    reply: { state: 'pending' },
  });
  expect(() => handle({ ...sync, attempt: next })).toThrow();
  server.decide(peer, next, true, false);
  expect(handle({ ...sync, attempt: next })).toMatchObject({ op: 'SYNC' });
  expect(() => handle(get)).toThrow();
  expect(new RoomServer().handle(peer, join, 'abc', true)).toMatchObject({
    reply: { state: 'ok' },
  });
});

test('profiles follow admission; thumbnails are incremental and resent after reconnect', () => {
  const server = new RoomServer();
  const profile = { login: 'user_2', photo: '/9j/abcd' };
  const request = { ...join, profile };
  server.handle(peer, request, '123', false);
  expect(server.pending[0]).toMatchObject(profile);
  expect(server.members()).toHaveLength(0);
  server.decide(peer, attempt, true, false);
  const members = server.members();
  expect(members[0]).toMatchObject(profile);
  const roster = () => server.roster(peer, members);
  const first = roster();
  expect(
    incoming({ v: 1, room: { title: 'R', members: first } }),
  ).toMatchObject({ room: { members: [profile] } });
  expect(roster()[0]).not.toHaveProperty('photo');
  server.handle(peer, request, '123', false);
  expect(roster()[0]).toMatchObject(profile);
});
test('reject malformed profile fields before creating an admission', () => {
  const server = new RoomServer();
  for (const profile of [
    { login: 'x y' },
    { login: 'a', photo: 'file:///a' },
    { login: 'a', photo: '/9j/' + 'a'.repeat(12000) },
  ]) {
    expect(() =>
      server.handle(peer, { ...join, profile }, '123', false),
    ).toThrow();
  }
  expect(server.pending).toHaveLength(0);
});

test('room peers can edit and delete only their own messages', () => {
  const server = new RoomServer();
  server.handle(peer, join, '123', true);
  const key = peer + ':' + attempt;
  const other = 'b'.repeat(64) + ':' + attempt;
  const change = (op: string, target: string, direct = false) =>
    server.handle(
      peer,
      {
        ...sync,
        message: {
          ...text,
          messageId: attempt.replace('0', '1'),
          change: op,
          target,
        },
      },
      '123',
      true,
      1,
      0,
      '',
      direct,
    );
  for (const op of ['edit', 'delete']) {
    expect(change(op, key)).toMatchObject({
      message: { sender: peer, change: op, target: key },
    });
    expect(() => change(op, other)).toThrow();
    expect(() => change(op, 'bad-key')).toThrow();
  }
  expect(() => change('edit', other, true)).toThrow();
  expect(change('delete', other, true)).toMatchObject({
    message: { change: 'delete', target: other },
  });
  expect(() => change('unknown', key)).toThrow();
});

test('reply keys, forwarding and captions survive sync, but untrusted quote text does not', () => {
  const replyTo = peer + ':' + attempt;
  const value = {
    ...file,
    sender: peer,
    row: 1,
    replyTo,
    caption: 'подпись',
    forwardedFrom: 'A',
    quote: { text: 'fake' },
  };
  const result = incoming({ v: 1, message: value });
  expect(result).toMatchObject({
    message: { caption: 'подпись', forwardedFrom: 'A', replyTo },
  });
  expect(result).not.toHaveProperty('message.quote');
  expect(() =>
    incoming({ v: 1, message: { ...value, replyTo: 'bad' } }),
  ).toThrow();
  expect(() =>
    incoming({ v: 1, message: { ...value, change: 'edit', target: replyTo } }),
  ).toThrow();
});

test('caption waits for its upload without blocking unrelated text', () => {
  const attachment = { ...file, sender: peer };
  const edit = { change: 'edit', target: peer + ':' + attempt };
  const data = { attempt, after: 0, queue: [attachment, edit, text] };
  expect(nextBatch(data).request.message).toEqual(text);
  expect(
    nextBatch({ ...data, queue: [attachment, edit], direct: true }).request
      .message,
  ).toEqual(attachment);
  expect(nextBatch({ ...data, queue: [edit] }).request.message).toEqual(edit);
});

test.each([false, true])(
  'replies follow pending files and nested replies (direct=%s)',
  direct => {
    const attachment = { ...file, sender: peer };
    const reply = {
      ...text,
      sender: peer,
      messageId: attempt.replace('0', '1'),
      replyTo: peer + ':' + attachment.messageId,
    };
    const nested = {
      ...reply,
      messageId: attempt.replace('0', '2'),
      replyTo: peer + ':' + reply.messageId,
    };
    const batch = (queue: object[]) =>
      nextBatch({ attempt, after: 0, direct, queue });
    expect(batch([attachment, reply, nested, text]).request.message).toBe(text);
    const first = batch([attachment, reply, nested]);
    expect(first.request.message).toBe(direct ? attachment : undefined);
    expect(first.file).toBe(direct ? undefined : attachment);
    expect(batch([reply, nested]).request.message).toBe(reply);
    expect(batch([nested]).request.message).toBe(nested);
  },
);

test('an attachment replying to queued text waits for its acknowledgement', () => {
  const parent = { ...text, sender: peer };
  const reply = {
    ...file,
    messageId: attempt.replace('0', '1'),
    replyTo: peer + ':' + parent.messageId,
  };
  const batch = nextBatch({ attempt, after: 0, queue: [parent, reply] });
  expect(batch.request.message).toBe(parent);
  expect(batch.file).toBeUndefined();
  expect(nextBatch({ attempt, after: 1, queue: [reply] }).file).toBe(reply);
});

test('browser grants are temporary, revocable and cannot use saved trust', () => {
  const server = new RoomServer();
  const request = (packet: object) =>
    server.handle(peer, packet, '123', true, Date.now(), 0, '', false, true);
  expect(request(join)).toMatchObject({ reply: { state: 'pending' } });
  expect(server.pending[0].browser).toBe(true);
  const download = {
    v: 1,
    attempt,
    op: 'GET',
    key: peer + ':' + attempt,
    pos: 0,
    version: peer,
  };
  expect(() => request(sync)).toThrow();
  expect(() => request(download)).toThrow();
  server.decide(peer, attempt, true, true);
  expect(server.snapshot().grants).toEqual({});
  expect(request(sync)).toMatchObject({ message: { sender: peer, name: 'B' } });
  expect(request(download)).toMatchObject({ op: 'GET' });
  server.remove(peer);
  expect(() => request(download)).toThrow();
  expect(() => request(sync)).toThrow();
  expect(request(join)).toMatchObject({ reply: { state: 'pending' } });
  server.closeBrowser(peer);
  expect(server.pending).toHaveLength(0);
});
