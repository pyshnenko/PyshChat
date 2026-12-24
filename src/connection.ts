import { endpoint } from './direct';
import { record, integer } from './protocol';

export type ConnectionState =
  | 'connecting'
  | 'pending'
  | 'connected'
  | 'synchronizing'
  | 'discovering'
  | 'reconnecting'
  | 'offline'
  | 'securityError'
  | 'rejected'
  | 'closed';

export function retry(
  keyChanged: boolean,
  failures = 0,
  random = Math.random(),
) {
  if (keyChanged)
    return {
      phase: 'securityError',
      status: 'Ключ сервера изменился',
      stop: true,
    };
  const seconds = [0, 1, 2, 5, 10, 30][Math.min(integer(failures), 5)];
  const delay = Math.min(
    30000,
    Math.round(seconds * 1000 * (0.9 + 0.2 * random)),
  );
  return {
    phase: failures >= 5 ? 'offline' : 'reconnecting',
    status:
      failures >= 5 ? 'Нет связи · повторяем подключение' : 'Переподключение…',
    delay,
  };
}

// NSD is only a hint. TLS must still verify the original key before JOIN.
export function rediscover(raw: unknown) {
  const data = record(raw);
  if (!data.roomId || !data.ownerId || !Array.isArray(data.rooms)) return {};
  for (const candidate of data.rooms) {
    try {
      const r = record(candidate);
      if (r.roomId !== data.roomId || r.ownerId !== data.ownerId) continue;
      const next = endpoint({ address: r.host, port: r.port });
      if (next.address !== data.host || next.port !== data.port) return next;
    } catch {
      continue;
    }
  }
  return {};
}

// Only event-capable hosts extend the legacy 10s presence lease.
export function idleDelay(rounds: number, events = false) {
  if (events && rounds >= 4) return 20000;
  return rounds < 4 ? 650 : rounds < 10 ? 1500 : 3000;
}
