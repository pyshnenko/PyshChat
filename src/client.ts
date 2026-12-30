import { validLogin, parsePhoto } from './profile';
import {
  check,
  fingerprint,
  id,
  integer,
  message,
  record,
  string,
} from './protocol';

import { endpoint } from './direct';
export function joinResult(raw: unknown) {
  const reply = record(raw);
  check(reply.v === 1);
  switch (reply.state) {
    case 'ok':
      return {
        admitted: true,
        status: 'В сети',
        remember: reply.remember === true,
      };
    case 'pending':
      return { admitted: false, status: 'Ожидание решения', delay: 1500 };
    case 'removed':
      return { admitted: false, status: 'Вас удалили из группы', stop: true };
    case 'denied':
      return { admitted: false, status: 'Заявка отклонена', stop: true };
    default:
      throw new Error('Неизвестный ответ');
  }
}
export function nextBatch(raw: unknown) {
  const data = record(raw);
  check(Array.isArray(data.queue));
  const queue = data.queue.map(record);
  // A caption change must not overtake the initial upload.
  const text = queue.find(
    m =>
      m.version === undefined &&
      !(
        (m.change === 'edit' || m.interaction) &&
        queue.some(
          file =>
            file.version && file.sender + ':' + file.messageId === m.target,
        )
      ),
  );
  const file = queue.find(m => m.version !== undefined);
  return {
    request: {
      op: 'SYNC',
      ...(data.directPort
        ? { directPort: data.directPort, lan: data.lan }
        : {}),
      attempt: id(data.attempt),
      after: integer(data.after),
      read: integer(data.read ?? 0, 0, integer(data.after)),
      message: text ?? (data.direct ? file : undefined),
    },
    file: data.direct ? undefined : file,
  };
}
export function incoming(raw: unknown) {
  const reply = record(raw);
  check(reply.v === 1);
  if (reply.state === 'removed') return joinResult(reply);
  const offers = reply.offers ?? [];
  check(Array.isArray(offers) && offers.length <= 24);
  const tickets = offers.map(value => {
    const ticket = record(value);
    return {
      peer: fingerprint(ticket.peer),
      port: integer(ticket.port, 1, 65535),
      token: id(ticket.token),
    };
  });
  const room = reply.room === undefined ? undefined : parseRoom(reply.room);
  if (reply.message === undefined) return { delay: 650, room, tickets };
  const m = record(reply.message);
  return {
    message: message(m, fingerprint(m.sender), string(m.name, 40)),
    row: integer(m.row, 1),
    tickets,
    room,
  };
}
export { retry } from './connection';

function parseRoom(raw: unknown) {
  const room = record(raw);
  check(Array.isArray(room.members) && room.members.length <= 49);
  return {
    roomDM: room.roomDM !== false,
    fileLimit: integer(room.fileLimit ?? 2 ** 31, 0, 2 ** 31),
    wake: room.wake === true,
    title: string(room.title, 40),
    members: room.members.map(value => {
      const member = record(value);
      const received = integer(member.received);
      const login = member.login;
      check(
        login === undefined || (typeof login === 'string' && validLogin(login)),
      );
      return {
        id: fingerprint(member.id),
        ...(member.noDM === true ? { noDM: true } : {}),
        ...(member.browser === true && member.spki
          ? { spki: string(member.spki, 124) }
          : {}),
        ...(member.browser === true ? { browser: true } : {}),
        ...(member.endpoint ? { endpoint: endpoint(member.endpoint) } : {}),
        name: string(member.name, 40),
        ...(login ? { login } : {}),
        ...(member.hasPhoto === true
          ? {
              hasPhoto: true,
              photo:
                member.photo === undefined
                  ? undefined
                  : parsePhoto(member.photo),
            }
          : {}),
        received,
        read: integer(member.read, 0, received),
        online: member.online === true,
      };
    }),
  };
}
