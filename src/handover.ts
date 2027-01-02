import { endpoint } from './direct';
import { check, fingerprint, id, integer, record } from './protocol';

// Called only after RoomServer has authorized the SYNC sender. Both the
// TLS identity and the original admission nonce must still match the plan.
export function handoverStep(raw: unknown, peer: string, sync: unknown) {
  const plan = record(raw);
  const req = record(sync);
  const token = id(plan.id);
  if (!plan.attempt || plan.attempt !== req.attempt || req.op !== 'SYNC')
    return { token, state: 'changed' };
  if (!req.handover) return;
  const answer = record(req.handover);
  if (answer.id !== token) return;
  const candidate = fingerprint(peer) === fingerprint(plan.target);
  if (answer.state === 'failed') return { token, state: 'failed' };
  if (candidate && answer.state === 'declined')
    return { token, state: 'declined' };
  if (candidate && answer.state === 'preparing' && plan.phase === 'offer')
    return { token, state: 'preparing' };
  if (answer.state !== 'ready' || req.after !== plan.latest) return;
  if (candidate)
    return { token, state: 'ready', port: integer(answer.port, 1, 65535) };
  if (plan.phase === 'verifying') return { token, state: 'ready' };
}

// Parsed only on an admitted, pinned group channel. A discovery announcement
// or a private message is never an instruction to switch servers.
export function handoverPacket(raw: unknown) {
  const p = record(raw);
  const common = {
    id: id(p.id),
    target: fingerprint(p.target),
    latest: integer(p.latest),
  };
  if (p.phase === 'offer') {
    return {
      ...common,
      phase: p.phase,
      bytes: integer(p.bytes),
      inventory: fingerprint(p.inventory),
    };
  }
  check(p.phase === 'verifying' || p.phase === 'switching');
  const { address, port } = endpoint(p);
  return { ...common, phase: p.phase, address, port };
}

export function transferAccess(raw: unknown, owner: string, next: string) {
  const { grants } = record(raw);
  const entries = Object.entries(record(grants));
  check(entries.length > 0 && entries.length <= 48 && owner !== next);
  const admitted = Object.fromEntries(
    entries.map(([peer, nonce]) => [fingerprint(peer), id(nonce)]),
  );
  check(admitted[fingerprint(owner)] && !(fingerprint(next) in admitted));
  return { delegated: true, grants: admitted, manual: [], removed: {} };
}
