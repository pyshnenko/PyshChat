import { rediscover, idleDelay } from './connection';
import { profileFields } from './profile';
import { notificationPreview, shouldAlert } from './notifications';
import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { directHost } from './direct';
import { handoverPacket, handoverStep, transferAccess } from './handover';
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
function alertEvent(event: object) {
  api.command('alert', JSON.stringify(event)).catch(() => {});
}
export function markRead(session: string, row: number) {
  if (current && row > (reads.get(session) ?? 0)) {
    reads.set(session, row);
    api
      .command('readChanged', JSON.stringify({ session, position: row }))
      .catch(() => {
        if (reads.get(session) === row) reads.delete(session);
      });
  }
}
function control(kind: string, session: string, raw: unknown) {
  const data = record(raw);
  switch (kind) {
    case 'handoverPacket':
      return handoverPacket(data);
    case 'handoverAccess':
      return transferAccess(
        data.access,
        fingerprint(data.owner),
        fingerprint(data.target),
      );
    case 'handoverPlan': {
      const server = servers.get(session);
      check(server);
      return server.handover(
        fingerprint(data.owner),
        session,
        fingerprint(data.target),
      );
    }
    case 'handoverRole':
      if (data.access) servers.set(session, new RoomServer(data.access));
      else servers.delete(session);
      return {};
    case 'route':
      return {
        hostId: directHost(
          fingerprint(data.owner),
          fingerprint(data.self),
          fingerprint(data.other),
        ),
      };
    case 'browserClosed': {
      const peer = fingerprint(data.peer);
      servers.get(session)?.closeBrowser(peer);
      alertEvent({ kind: 'decided', session, id: peer });
      return {};
    }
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
      const joining = !direct && record(data.request).op === 'JOIN';
      const before = joining
        ? server.pending.find(g => g.id === data.peer)
        : undefined;
      const decision = server.handle(
        fingerprint(data.peer),
        data.request,
        string(data.code, 10),
        direct || data.remember === true,
        Date.now(),
        latest,
        observed,
        direct,
        data.browser === true,
      );
      if (joining) {
        const guest = server.pending.find(g => g.id === data.peer);
        if (guest && guest.attempt !== before?.attempt) {
          const { id: peer, name, code, attempt } = guest;
          alertEvent({
            kind: 'request',
            session,
            id: peer,
            name,
            code,
            attempt,
          });
        }
      }
      if (decision.op !== 'SYNC') return decision;
      const owner = {
        id: fingerprint(data.ownerId),
        name: string(data.ownerName, 40),
        ...(direct ? {} : ownProfile),
        ...(data.showPhoto === false ? { photo: undefined } : {}),
        ...(data.noDM === true ? { noDM: true } : {}),
        received: latest,
        read: Math.min(latest, integer(data.read ?? 0)),
        online: true,
        ...(data.endpoint ? { endpoint: data.endpoint } : {}),
      };
      return {
        ...decision,
        ...(data.handover && !direct && !data.browser
          ? {
              handoverStep: handoverStep(
                data.handover,
                fingerprint(data.peer),
                data.request,
              ),
            }
          : {}),
        room: {
          roomDM: data.roomDM !== false,
          fileLimit: data.fileLimit,
          title: string(data.title, 40),
          members: server.roster(
            fingerprint(data.peer),
            [owner, ...server.members(Date.now(), observed)].map(member =>
              data.roomDM === false || member.noDM
                ? { ...member, endpoint: undefined, webDm: undefined }
                : member,
            ),
          ),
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
        read: Math.min(integer(data.after), integer(data.read ?? 0)),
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

DeviceEventEmitter.addListener('PyshAlert', (json: string) => {
  const event = JSON.parse(json);
  if (event.kind === 'message') {
    if (!shouldAlert(event.channel, AppState.currentState === 'active')) return;
    const m = event.message;
    event.name = m.name;
    event.preview = notificationPreview(m);
    event.photo =
      photos.get(event.session)?.get(m.sender) ??
      servers
        .get(event.session)
        ?.members()
        .find(g => g.id === m.sender)?.photo;
    delete event.message;
  }
  alertEvent(event);
});
DeviceEventEmitter.addListener('PyshDecision', (json: string) => {
  call('decide', JSON.parse(json)).catch(() => {});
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
  const session =
    action === 'decide' && data.session ? id(data.session) : current;
  const server = session ? servers.get(session) : undefined;
  if (action === 'handover' && data.action === 'offer') {
    check(session && server && session === data.session);
    const plan = server.handover(
      fingerprint(data.owner),
      session,
      fingerprint(data.target),
    );
    await api.command('handover', JSON.stringify({ ...data, plan }));
    return {};
  }
  const persist = async (s: RoomServer) =>
    api.command('access', JSON.stringify({ session, access: s.snapshot() }));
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
    const remember =
      data.remember === true &&
      !server.pending.find(g => g.id === peer)?.browser;
    const name = server.decide(
      peer,
      id(data.attempt),
      data.accept === true,
      remember,
    );
    await persist(server);
    alertEvent({ kind: 'decided', session, id: peer });
    if (data.accept && remember)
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
          read: host.read ?? 0,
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
      for (const dialog of Object.values(group.dialogs ?? {})) {
        if (dialog.hosting)
          dialog.members = servers.get(dialog.session)?.members() ?? [];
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
