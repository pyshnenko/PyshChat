import { DeviceEventEmitter, NativeModules } from 'react-native';
import { RoomServer } from './server';
import { incoming, joinResult, nextBatch, retry } from './client';
import {
  check,
  fingerprint,
  id,
  invitation,
  message,
  record,
  string,
} from './protocol';
import type { State } from './types';

const api: {
  command(action: string, payload: string): Promise<string>;
  respond(id: string, result: string): void;
} = NativeModules.PyshChat;
const servers = new Map<string, RoomServer>();
function control(kind: string, session: string, raw: unknown) {
  const data = record(raw);
  switch (kind) {
    case 'server': {
      let server = servers.get(session);
      if (!server) {
        server = new RoomServer();
        servers.set(session, server);
      }
      return server.handle(
        fingerprint(data.peer),
        data.request,
        string(data.code, 10),
        data.remember === true,
      );
    }
    case 'local':
      return message(
        data.message,
        fingerprint(data.sender),
        string(data.name, 40),
      );
    case 'join':
      return joinResult(data);
    case 'incoming':
      return incoming(data);
    case 'batch':
      return nextBatch(data);
    case 'retry':
      return retry(data.changed === true);
    default:
      throw new Error('Неизвестная команда');
  }
}
// One process-level listener, independent of screen mounting and foreground polling.
DeviceEventEmitter.addListener('PyshControl', (json: string) => {
  const event = JSON.parse(json);
  try {
    api.respond(
      event.id,
      JSON.stringify(control(event.kind, event.session, event.data)),
    );
  } catch {
    api.respond(event.id, '');
  }
});

let current: string | undefined;
export async function call(
  action: string,
  payload: object = {},
): Promise<State> {
  const data = record(payload);
  const server = current ? servers.get(current) : undefined;
  if (action === 'decide') {
    check(server);
    const peer = fingerprint(data.id);
    const name = server.decide(
      peer,
      id(data.attempt),
      data.accept === true,
      data.remember === true,
    );
    if (data.accept && data.remember)
      await api.command('remember', JSON.stringify({ id: peer, name }));
    return {};
  }
  if (
    action === 'forget' &&
    typeof data.key === 'string' &&
    data.key.startsWith('guest:')
  )
    server?.revoke(data.key.slice(6));
  const result = JSON.parse(await api.command(action, JSON.stringify(payload)));
  if (action === 'state') {
    current = result.session?.session;
    if (result.session?.hosting && current)
      result.session.pending = servers.get(current)?.pending ?? [];
    if (result.invite) {
      try {
        result.invite = invitation(result.invite);
      } catch {
        delete result.invite;
        result.notice = 'Некорректное приглашение';
        await api.command('cancel', '{}');
      }
    }
  }
  if (action === 'stop' || (action === 'state' && !result.session))
    servers.clear();
  return result;
}
