import { profileFields } from './profile';
import {
  check,
  fingerprint,
  id,
  integer,
  message,
  messageKey,
  record,
  string,
} from './protocol';
import { endpoint, peerRoute, type Endpoint } from './direct';
type Admission = ReturnType<typeof profileFields> & {
  endpoint?: Endpoint;
  received: number;
  read: number;
  lastSeen: number;
  events?: boolean;
  browser?: boolean;
  noDM?: boolean;
  spki?: string;
  webDm?: boolean;
  handover?: boolean;
  attempt: string;
  name: string;
  code: string;
  state: 'pending' | 'ok' | 'denied';
  remember: boolean;
};
export class RoomServer {
  private guests = new Map<string, Admission>();
  // Removal overrides saved device trust only for this room.
  private manualOnly = new Set<string>();
  private removedAttempts = new Map<string, string>();
  private attempts: number[] = [];
  // A one-session grant is tied to both the authenticated key and JOIN nonce.
  private grants = new Map<string, string>();
  private delegated = false;
  constructor(saved?: unknown) {
    if (saved == null) return;
    const s = record(saved);
    this.delegated = s.delegated === true;
    for (const [peer, attempt] of Object.entries(record(s.grants)))
      this.grants.set(fingerprint(peer), id(attempt));
    for (const [peer, attempt] of Object.entries(record(s.removed)))
      this.removedAttempts.set(fingerprint(peer), id(attempt));
    check(Array.isArray(s.manual));
    for (const peer of s.manual) this.manualOnly.add(fingerprint(peer));
  }
  snapshot() {
    return {
      ...(this.delegated ? { delegated: true } : {}),
      grants: Object.fromEntries(this.grants),
      removed: Object.fromEntries(this.removedAttempts),
      manual: [...this.manualOnly],
    };
  }
  // Only live, already admitted Android sessions move. In particular, do
  // not copy either device's remembered guests or pending applications.
  handover(owner: string, attempt: string, target: string, now = Date.now()) {
    fingerprint(owner);
    fingerprint(target);
    const next = this.guests.get(target);
    check(
      owner !== target &&
        next?.state === 'ok' &&
        next.endpoint &&
        !this.pending.length,
    );
    const grants: Record<string, string> = { [owner]: id(attempt) };
    for (const [peer, g] of this.guests) {
      if (g.state !== 'ok') continue;
      check(
        peer !== owner &&
          !g.browser &&
          g.handover &&
          g.events &&
          now - g.lastSeen < 35000,
      );
      if (peer !== target) grants[peer] = g.attempt;
    }
    return {
      address: next.endpoint.address,
      targetAttempt: next.attempt,
      access: { delegated: true, grants, manual: [], removed: {} },
    };
  }
  members(now = Date.now(), observed = '') {
    return Array.from(this.guests)
      .filter(([, g]) => g.state === 'ok')
      .map(([peer, g]) => ({
        id: peer,
        ...(g.noDM ? { noDM: true } : {}),
        ...(g.spki ? { spki: g.spki } : {}),
        ...(g.webDm ? { webDm: true } : {}),
        ...(g.browser ? { browser: true } : {}),
        ...(g.handover ? { handover: true } : {}),
        ...(g.endpoint ? { endpoint: peerRoute(g.endpoint, observed) } : {}),
        name: g.name,
        ...(g.login ? { login: g.login, photo: g.photo } : {}),
        received: g.received,
        read: g.read,
        online: now - g.lastSeen < (g.events ? 35000 : 10000),
      }));
  }
  // Each control link gets at most one changed thumbnail per SYNC (64 KiB frame).
  private sent = new Map<string, Map<string, string>>();
  roster(peer: string, members: { id: string; photo?: string }[]) {
    let sent = this.sent.get(peer);
    if (!sent) {
      sent = new Map();
      this.sent.set(peer, sent);
    }
    let included = false;
    return members.map(({ photo, ...member }) => {
      if (!photo) {
        sent.delete(member.id);
        return member;
      }
      if (!included && sent.get(member.id) !== photo) {
        included = true;
        sent.set(member.id, photo);
        return { ...member, photo, hasPhoto: true };
      }
      return { ...member, hasPhoto: true };
    });
  }
  get pending() {
    return Array.from(this.guests, ([peer, g]) => ({ id: peer, ...g })).filter(
      g => g.state === 'pending',
    );
  }
  decide(peer: string, attempt: string, accept: boolean, remember: boolean) {
    const g = this.guests.get(peer);
    check(g?.state === 'pending' && g.attempt === attempt);
    g.state = accept ? 'ok' : 'denied';
    g.remember = !g.browser && accept && remember;
    if (accept && !g.browser) this.grants.set(peer, attempt);
    else this.grants.delete(peer);
    return g.name;
  }
  closeBrowser(peer: string) {
    if (!this.guests.get(peer)?.browser) return;
    this.guests.delete(peer);
    this.sent.delete(peer);
    for (const cache of this.sent.values()) cache.delete(peer);
  }
  remove(peer: string) {
    const guest = this.guests.get(peer);
    check(guest?.state === 'ok');
    if (guest.browser) return this.closeBrowser(peer);
    this.grants.delete(peer);
    this.manualOnly.add(peer);
    this.removedAttempts.set(peer, guest.attempt);
    this.guests.delete(peer);
    this.sent.delete(peer);
    for (const cache of this.sent.values()) cache.delete(peer);
  }
  revoke(peer: string) {
    this.grants.delete(peer);
    this.manualOnly.add(peer);
    const g = this.guests.get(peer);
    if (g) {
      g.state = 'denied';
      g.remember = false;
    }
  }
  private join(
    peer: string,
    attempt: string,
    name: string,
    code: string,
    remember: boolean,
    now: number,
    profile: ReturnType<typeof profileFields>,
  ) {
    let g = this.guests.get(peer);
    if (!g || g.attempt !== attempt) {
      this.attempts = this.attempts.filter(time => now - time < 60000);
      const rejoining = g !== undefined && g.state !== 'denied';
      const pending = this.pending.length;
      const restoring = this.grants.get(peer) === attempt;
      check(
        (restoring || this.attempts.length < 20) &&
          (rejoining || (pending < 32 && pending + this.members().length < 48)),
      );
      if (!restoring) this.attempts.push(now);
      g = {
        ...profile,
        received: g?.received ?? 0,
        read: g?.read ?? 0,
        lastSeen: now,
        attempt,
        name,
        code,
        state: remember || restoring ? 'ok' : 'pending',
        remember,
      };
      this.guests.set(peer, g);
    }
    check(g.name === name);
    this.sent.delete(peer);
    return { op: 'JOIN', reply: { state: g.state, remember: g.remember } };
  }
  handle(
    peer: string,
    raw: unknown,
    code: string,
    remember: boolean,
    now = Date.now(),
    latest = Number.MAX_SAFE_INTEGER,
    observed = '',
    direct = false,
    browser = false,
  ) {
    fingerprint(peer);
    const req = record(raw);
    check(req.v === 1);
    const attempt = id(req.attempt);
    if (this.removedAttempts.get(peer) === attempt) {
      check(req.op === 'JOIN' || req.op === 'SYNC');
      return { op: 'REMOVED', reply: { state: 'removed' } };
    }
    if (req.op === 'JOIN') {
      const joined = this.join(
        peer,
        attempt,
        string(req.name, 40),
        code,
        !browser && remember && !this.delegated && !this.manualOnly.has(peer),
        now,
        profileFields(req.profile),
      );
      if (browser) this.guests.get(peer)!.browser = true;
      return joined;
    }
    const g = this.guests.get(peer);
    check(g?.state === 'ok' && g.attempt === attempt);
    switch (req.op) {
      case 'TUNNEL': {
        const target = fingerprint(req.target);
        const other = this.guests.get(target);
        check(
          !direct &&
            target !== peer &&
            other?.state === 'ok' &&
            now - other.lastSeen < (other.events ? 35000 : 10000),
        );
        return { op: req.op, target };
      }
      case 'SYNC': {
        if (!direct && req.spki !== undefined) {
          const spki = string(req.spki, 124);
          check(
            /^[A-Za-z0-9+/]{122}==$/.test(spki) && (!g.spki || g.spki === spki),
          );
          g.spki = spki;
        }
        const m =
          req.message === undefined
            ? undefined
            : message(req.message, peer, g.name);
        check(direct || !m?.version);
        if (!direct) check(m?.interaction !== 'pin');
        // A room client may only retract its own message. Private chats have two participants.
        if (!direct && m?.change) check(m.target?.startsWith(peer + ':'));
        if (!direct && observed && req.directPort) {
          g.handover = !browser && req.handoverVersion === 1;
          g.noDM = req.noDM === true;
          g.webDm = !g.noDM && req.webDm === true;
          g.endpoint = endpoint({
            address: observed,
            port: req.directPort,
            lan: req.lan,
          });
        }
        const after = integer(req.after, 0, latest);
        const read = integer(req.read ?? 0, 0, after);
        const changed = after > g.received || read > g.read;
        g.events = req.events === true;
        g.lastSeen = now;
        g.received = Math.max(g.received, after);
        g.read = Math.max(g.read, read);
        return { op: req.op, after, message: m, changed };
      }
      case 'PUT': {
        const m = message(req.message, peer, g.name);
        check(m.version);
        return { op: req.op, message: m };
      }
      case 'GET': {
        const key = messageKey(req.key);
        return {
          op: req.op,
          key,
          version: fingerprint(req.version),
          pos: integer(req.pos, 0, 2 ** 31),
        };
      }
      default:
        throw new Error('Неизвестная операция');
    }
  }
}
