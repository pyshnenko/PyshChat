import { rediscover, idleDelay } from './connection';
import { profileFields } from './profile';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { directHost } from './direct';
import { RoomServer } from './server';
import { incoming, joinResult, nextBatch, retry } from './client';
import {
  check,
  fingerprint,
  id,
  invitation,
  integer,
  message,
  record,
  string,
} from './protocol';
import type { Session, State } from './types';

const api: {
  command(action: string, payload: string): Promise<string>;
  respond(id: string, result: string): void;
} = NativeModules.PyshChat;
let ownProfile: ReturnType<typeof profileFields> = {};
const photos = new Map<string, Map<string, string>>();
const servers = new Map<string, RoomServer>();
const reads = new Map<string, number>();
export function markRead(session: string, row: number) {
  if (current && row > (reads.get(session) ?? 0)) {
    reads.set(session, row);
    api.command('readChanged', JSON.stringify({ session })).catch(() => {});
  }
}
function control(kind: string, session: string, raw: unknown) {
  const data = record(raw);
  switch (kind) {
    case 'route':
      return {
        hostId: directHost(
          fingerprint(data.owner),
          fingerprint(data.self),
          fingerprint(data.other),
        ),
      };
    case 'server': {
      let server = servers.get(session);
      if (!server) {
        check(record(data.request).op === 'JOIN');
        server = new RoomServer(data.access);
        servers.set(session, server);
      }
      const latest = integer(data.latest);
      const direct = data.direct === true;
      const observed = typeof data.observed === 'string' ? data.observed : '';
      const decision = server.handle(
        fingerprint(data.peer),
        data.request,
        string(data.code, 10),
        direct || data.remember === true,
        Date.now(),
        latest,
        observed,
        direct,
      );
      if (decision.op !== 'SYNC') return decision;
      const owner = {
        id: fingerprint(data.ownerId),
        name: string(data.ownerName, 40),
        ...(direct ? {} : ownProfile),
        received: latest,
        read: Math.min(latest, reads.get(session) ?? 0),
        online: true,
        ...(data.endpoint ? { endpoint: data.endpoint } : {}),
      };
      return {
        ...decision,
        room: {
          title: string(data.title, 40),
          members: server.roster(fingerprint(data.peer), [
            owner,
            ...server.members(Date.now(), observed),
          ]),
          wake: data.wake === true,
        },
      };
    }
    case 'local':
      return message(
        data.message,
        fingerprint(data.sender),
        string(data.name, 40),
      );
    case 'join':
      return joinResult(data);
    case 'incoming': {
      const result = incoming(data);
      if ('room' in result && result.room) {
        const previous = photos.get(session);
        const next = new Map<string, string>();
        for (const member of result.room.members) {
          if (!member.hasPhoto) continue;
          const photo = member.photo ?? previous?.get(member.id);
          if (photo) next.set(member.id, photo);
          delete member.photo;
        }
        photos.set(session, next);
      }
      return result;
    }
    case 'batch':
      return nextBatch({
        ...data,
        read: Math.min(integer(data.after), reads.get(session) ?? 0),
      });
    case 'retry':
      return retry(data.changed === true, integer(data.failures));
    case 'rediscover':
      return rediscover(data);
    case 'idle':
      return { delay: idleDelay(integer(data.rounds), data.events === true) };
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
// The foreground service may start React without mounting a screen.
DeviceEventEmitter.addListener('PyshResume', () => {
  call('resumeBackground').catch(() => {});
});
call('ready')
  .then(() => call('resumeBackground'))
  .catch(() => {});
export async function call(
  action: string,
  payload: object = {},
): Promise<State> {
  const data = record(payload);
  const server = current ? servers.get(current) : undefined;
  const persist = async (s: RoomServer) =>
    api.command(
      'access',
      JSON.stringify({ session: current, access: s.snapshot() }),
    );
  if (action === 'removeMember') {
    check(server && data.session === current);
    server.remove(fingerprint(data.id));
    await persist(server);
    await api.command('disconnect', JSON.stringify({ id: data.id }));
    return {};
  }
  if (action === 'decide') {
    check(server);
    const peer = fingerprint(data.id);
    const name = server.decide(
      peer,
      id(data.attempt),
      data.accept === true,
      data.remember === true,
    );
    await persist(server);
    if (data.accept && data.remember)
      await api.command('remember', JSON.stringify({ id: peer, name }));
    return {};
  }
  if (
    action === 'forget' &&
    typeof data.key === 'string' &&
    data.key.startsWith('guest:')
  ) {
    const peer = data.key.slice(6);
    server?.revoke(peer);
    if (server) await persist(server);
    if (server) await api.command('disconnect', JSON.stringify({ id: peer }));
  }
  if (action === 'saveProfile') profileFields(payload);
  const result = JSON.parse(await api.command(action, JSON.stringify(payload)));
  if (action === 'profile' || action === 'ready')
    ownProfile = profileFields(result.profile);
  if (action === 'saveProfile') ownProfile = profileFields(payload);
  if (action === 'state') {
    current = result.session?.session;
    if (result.session?.hosting && current) {
      const host = result.session;
      const local = servers.get(current);
      host.pending = local?.pending ?? [];
      host.members = [
        {
          id: host.ownerId,
          name: host.ownerName,
          ...ownProfile,
          received: host.latest,
          read: reads.get(current) ?? 0,
          online: true,
        },
        ...(local?.members() ?? []),
      ];
    }
    const group = result.session as Session | undefined;
    if (group?.admitted) {
      if (!group.hosting) {
        const cache = photos.get(group.session);
        for (const m of group.members)
          if (m.hasPhoto) m.photo = cache?.get(m.id);
      }
      const groupLast = group.messages?.filter(m => !m.mine).at(-1);
      group.unread =
        !!groupLast &&
        (group.hosting ? groupLast.row : groupLast.seq) >
          (reads.get(group.session) ?? 0);
      for (const dialog of Object.values(group.dialogs ?? {})) {
        if (dialog.hosting)
          dialog.members = servers.get(dialog.session)?.members() ?? [];
        const last = dialog.messages?.filter(m => !m.mine).at(-1);
        dialog.unread =
          !!last &&
          (dialog.hosting ? last.row : last.seq) >
            (reads.get(dialog.session) ?? 0);
      }
    }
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
  if (action === 'stop' || (action === 'state' && !result.session)) {
    current = undefined;
    photos.clear();
    servers.clear();
    reads.clear();
  }
  return result;
}
