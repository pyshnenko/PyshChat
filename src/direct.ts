import { check, fingerprint, integer, record, string } from './protocol';

export type Endpoint = { address: string; port: number; lan?: string };
function address(raw: unknown) {
  const value = string(raw, 64);
  check(/^[0-9a-f:.%]+$/i.test(value) && /[.:]/.test(value));
  if (!value.includes(':')) {
    const parts = value.split('.').map(Number);
    check(
      parts.length === 4 &&
        parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255),
    );
    const [a, b] = parts;
    check(
      a === 10 ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b < 32) ||
        (a === 169 && b === 254),
    );
  }
  return value;
}
export function endpoint(raw: unknown): Endpoint {
  const data = record(raw);
  return {
    address: address(data.address),
    port: integer(data.port, 1, 65535),
    ...(data.lan ? { lan: address(data.lan) } : {}),
  };
}

// The observed address normally wins. Two clients behind the same NAT can
// share an external address while still having distinct LAN addresses.
export function peerRoute(peer: Endpoint, observed: string) {
  return {
    address: peer.address === observed && peer.lan ? peer.lan : peer.address,
    port: peer.port,
  };
}

export function directHost(owner: string, self: string, other: string) {
  fingerprint(owner);
  fingerprint(self);
  fingerprint(other);
  check(self !== other);
  return self === owner || other === owner
    ? owner
    : self < other
    ? self
    : other;
}

export type Route =
  | 'offline'
  | 'checking'
  | 'direct'
  | 'webRelay'
  | 'relay'
  | 'fileRelay'
  | 'keyChanged';
export function routeLabel(route?: Route) {
  switch (route) {
    case 'offline':
      return 'Не в сети';
    case 'webRelay':
      return 'Через сервер · владелец видит переписку';
    case 'relay':
      return 'Напрямую недоступно · через сервер';
    case 'fileRelay':
      return 'Файл через сервер · нет прямой связи';
    case 'direct':
      return 'Прямое соединение';
    case 'keyChanged':
      return 'Ключ собеседника изменился';
    default:
      return 'Проверяем связь…';
  }
}
