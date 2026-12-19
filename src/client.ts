import {
  check,
  fingerprint,
  id,
  integer,
  message,
  record,
  string,
} from './protocol';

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
  const text = queue.find(m => m.version === undefined);
  const file = queue.find(m => m.version !== undefined);
  return {
    request: {
      op: 'SYNC',
      attempt: id(data.attempt),
      after: integer(data.after),
      message: text,
    },
    file,
  };
}
export function incoming(raw: unknown) {
  const reply = record(raw);
  check(reply.v === 1);
  if (reply.message === undefined) return { delay: 650 };
  const m = record(reply.message);
  return {
    message: message(m, fingerprint(m.sender), string(m.name, 40)),
    row: integer(m.row, 1),
  };
}
export function retry(keyChanged: boolean) {
  return keyChanged
    ? { status: 'Ключ сервера изменился', stop: true }
    : { status: 'Нет связи · повтор через 3 с', delay: 3000 };
}
