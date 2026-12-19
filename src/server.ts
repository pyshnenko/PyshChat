import {
  check,
  fingerprint,
  id,
  integer,
  message,
  record,
  string,
} from './protocol';
type Admission = {
  attempt: string;
  name: string;
  code: string;
  state: 'pending' | 'ok' | 'denied';
  remember: boolean;
};
export class RoomServer {
  private guests = new Map<string, Admission>();
  private attempts: number[] = [];
  get pending() {
    return Array.from(this.guests, ([peer, g]) => ({ id: peer, ...g })).filter(
      g => g.state === 'pending',
    );
  }
  decide(peer: string, attempt: string, accept: boolean, remember: boolean) {
    const g = this.guests.get(peer);
    check(g?.state === 'pending' && g.attempt === attempt);
    g.state = accept ? 'ok' : 'denied';
    g.remember = accept && remember;
    return g.name;
  }
  revoke(peer: string) {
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
  ) {
    let g = this.guests.get(peer);
    if (!g || g.attempt !== attempt) {
      this.attempts = this.attempts.filter(time => now - time < 60000);
      check(this.attempts.length < 20 && this.pending.length < 32);
      this.attempts.push(now);
      g = { attempt, name, code, state: remember ? 'ok' : 'pending', remember };
      this.guests.set(peer, g);
    }
    check(g.name === name);
    return { op: 'JOIN', reply: { state: g.state, remember: g.remember } };
  }
  handle(
    peer: string,
    raw: unknown,
    code: string,
    remember: boolean,
    now = Date.now(),
  ) {
    fingerprint(peer);
    const req = record(raw);
    check(req.v === 1);
    const attempt = id(req.attempt);
    if (req.op === 'JOIN')
      return this.join(
        peer,
        attempt,
        string(req.name, 40),
        code,
        remember,
        now,
      );
    const g = this.guests.get(peer);
    check(g?.state === 'ok' && g.attempt === attempt);
    switch (req.op) {
      case 'SYNC': {
        const m =
          req.message === undefined
            ? undefined
            : message(req.message, peer, g.name);
        check(!m?.version);
        return { op: req.op, after: integer(req.after), message: m };
      }
      case 'PUT': {
        const m = message(req.message, peer, g.name);
        check(m.version);
        return { op: req.op, message: m };
      }
      case 'GET': {
        const key = string(req.key, 101);
        const [sender, mid] = key.split(':');
        check(key === fingerprint(sender) + ':' + id(mid));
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
