import { useEffect, useRef, useState } from 'react';

import {
  Monitor,
  withRelay,
  preferWifi,
  type Quality,
  type Level,
  type Allocation,
  type Report,
} from './callQuality';
type Kind = 'invite' | 'accept' | 'offer' | 'answer' | 'end' | 'busy';
export type Signal = {
  id: string;
  kind: Kind;
  video: boolean;
  sdp?: string;
  generation?: number;
  restart?: boolean;
};
type Stream = {
  getTracks(): { kind: string; enabled: boolean; stop(): void }[];
  release?: () => void;
};
type Description = { type: 'offer' | 'answer'; sdp: string };
export type Peer = {
  close(): void;
  describe(offer: boolean, restart?: boolean): Promise<void>;
  stats?(): Promise<Report>;
  adapt?(level: Level): Promise<void>;
  remote(description: Description): Promise<void>;
  local(): string | undefined;
};
export type Media<S extends Stream> = {
  allocate?(peer: string, id: string, ufrag: string): Promise<Allocation>;
  capture(video: boolean): Promise<S>;
  connect(stream: S, remote: (s: S) => void, status: (s: string) => void): Peer;
};
export function duration(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':');
}
export function useDuration(started?: number) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => tick(v => v + 1), 1000);
    return () => clearInterval(timer);
  }, [started]);
  return started
    ? ' · ' + duration(Math.max(0, Math.floor((Date.now() - started) / 1000)))
    : '';
}
export const labels = {
  incoming: 'Входящий вызов',
  outgoing: 'Вызываем…',
  connecting: 'Соединяем…',
  recovering: 'Восстанавливаем связь…',
  live: 'На связи',
};
type View<S> = {
  id: string;
  quality?: Quality;
  vpn?: boolean;
  started?: number;
  peer: string;
  video: boolean;
  phase: keyof typeof labels;
  local?: S;
  remote?: S;
  muted?: boolean;
  hidden?: boolean;
};
type Active<S> = View<S> & {
  id: string;
  caller: boolean;
  pc?: Peer;
  pending?: string;
  processing?: boolean;
  generation: number;
  canRestart?: boolean;
  negotiated?: boolean;
  checking?: boolean;
  nextProbe?: number;
  relayPort?: number;
  applied?: Level;
  poll?: ReturnType<typeof setInterval>;
};
type Send = (peer: string, data: Signal) => Promise<void>;
function release(stream: Stream) {
  if (stream.release) stream.release();
  else stream.getTracks().forEach(t => t.stop());
}
const failed =
  'Не удалось установить связь для звонка. Проверьте Wi-Fi и доступ к локальной сети через VPN.';
export class Calls<S extends Stream> {
  current?: Active<S>;
  private readonly recent = new Set<string>();
  private timeout?: ReturnType<typeof setTimeout>;
  constructor(
    private media: Media<S>,
    private send: Send,
    private render: (v?: View<S>) => void,
    private notice: (text: string) => void,
  ) {}
  private update(c: Active<S>) {
    if (this.current === c) this.render({ ...c });
  }
  private limit(c: Active<S>, ms: number, text: string) {
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => {
      if (this.current === c) this.end(text);
    }, ms);
  }
  private emit(c: Active<S>, kind: Kind, sdp?: string) {
    this.send(c.peer, {
      id: c.id,
      video: c.video,
      kind,
      sdp,
      ...(sdp && this.media.allocate
        ? { generation: c.generation, restart: true }
        : {}),
    }).catch(() => {
      if (this.current === c) this.end('Не удалось передать вызов', false);
    });
  }
  end(text = '', notify = true) {
    const c = this.current;
    if (!c) return;
    this.current = undefined;
    clearTimeout(this.timeout);
    clearInterval(c.poll);
    c.pc?.close();
    if (c.local) release(c.local);
    this.render();
    if (notify) this.emit(c, 'end');
    if (text) this.notice(text);
  }
  private ring(peer: string, id: string, video: boolean, caller: boolean) {
    const c: Active<S> = {
      id,
      peer,
      video,
      caller,
      generation: 0,
      phase: caller ? 'outgoing' : 'incoming',
    };
    this.current = c;
    this.update(c);
    this.limit(c, 35000, 'Нет ответа');
    if (caller) this.emit(c, 'invite');
  }
  dial(peer: string, video: boolean) {
    if (!this.current)
      this.ring(
        peer,
        Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
        video,
        true,
      );
  }
  accept() {
    const c = this.current;
    if (c?.phase === 'incoming') {
      this.emit(c, 'accept');
      this.start(c);
    }
  }
  toggle(kind: 'audio' | 'video') {
    const c = this.current;
    if (!c?.local) return;
    for (const t of c.local.getTracks())
      if (t.kind === kind) {
        t.enabled = !t.enabled;
        if (kind === 'audio') c.muted = !t.enabled;
        else c.hidden = !t.enabled;
      }
    this.update(c);
  }
  receive(peer: string, value: unknown) {
    if (!value || typeof value !== 'object') return;
    const { id, kind, video, sdp, generation = 0, restart } = value as Signal;
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9-]{8,64}$/.test(id) ||
      typeof video !== 'boolean'
    )
      return;
    const c = this.current;
    if (kind === 'invite') {
      // A repeated invitation must not reopen an already dismissed call.
      const key = peer + ':' + id;
      if (this.recent.has(key)) return;
      if (this.recent.size >= 128)
        this.recent.delete(this.recent.values().next().value!);
      this.recent.add(key);
      if (!c) this.ring(peer, id, video, false);
      else if (c.peer !== peer || id !== c.id)
        this.send(peer, { kind: 'busy', video, id }).catch(() => {});
      return;
    }
    if (!c || id !== c.id || peer !== c.peer || video !== c.video) return;
    if (kind === 'end')
      return this.end(
        c.phase === 'outgoing' ? 'Вызов отклонён' : 'Звонок завершён',
        false,
      );
    if (kind === 'busy' && c.phase === 'outgoing')
      return this.end('Собеседник занят', false);
    if (kind === 'accept' && c.phase === 'outgoing') return this.start(c);
    if (
      kind !== (c.caller ? 'answer' : 'offer') ||
      c.processing ||
      c.pending ||
      !Number.isSafeInteger(generation)
    )
      return;
    if (c.negotiated) {
      if (
        c.caller ||
        !c.canRestart ||
        !c.started ||
        generation !== c.generation + 1
      )
        return;
      c.generation = generation;
    } else if (
      generation !== c.generation ||
      (c.phase !== 'connecting' && !c.started)
    )
      return;
    c.canRestart = restart === true;
    if (
      typeof sdp !== 'string' ||
      sdp.length > 16000 ||
      !/^m=audio /m.test(sdp) ||
      (!video && /^m=video /m.test(sdp))
    )
      return this.end(failed);
    c.relayPort =
      Number(
        /^a=candidate:pyshbackup 1 udp \d+ \S+ (\d+) typ relay/m.exec(sdp)?.[1],
      ) || undefined;
    c.pending = sdp;
    this.apply(c);
  }
  private async start(c: Active<S>) {
    c.phase = 'connecting';
    this.update(c);
    this.limit(c, 30000, failed);
    try {
      const stream = await this.media.capture(c.video);
      if (this.current !== c) return release(stream);
      c.local = stream;
      this.update(c);
      c.pc = this.media.connect(
        stream,
        s => {
          c.remote = s;
          this.update(c);
        },
        state => {
          if (this.current !== c) return;
          if (state === 'connected') {
            clearTimeout(this.timeout);
            if (!c.started) this.observe(c);
            c.started ??= Date.now();
            c.phase = 'live';
            this.update(c);
          } else if (state === 'failed' || state === 'closed') this.end(failed);
          else if (state === 'disconnected' && c.phase === 'live') {
            c.phase = 'recovering';
            this.update(c);
            this.limit(c, 15000, failed);
            this.probe(c);
          }
        },
      );
      if (c.caller) await this.describe(c, c.pc);
      else this.apply(c);
    } catch {
      if (this.current === c)
        this.end(
          c.local
            ? failed
            : 'Проверьте доступ к микрофону' + (c.video ? ' и камере' : ''),
        );
    }
  }
  private probe(c: Active<S>) {
    if (!c.caller || !c.canRestart || !c.pc || !c.negotiated || c.processing)
      return;
    c.generation++;
    c.negotiated = false;
    c.nextProbe = Date.now() + 45000;
    this.describe(c, c.pc).catch(() => {
      if (this.current === c) this.end(failed);
    });
  }
  private observe(c: Active<S>) {
    const pc = c.pc;
    if (!pc?.stats) return;
    const monitor = new Monitor();
    c.nextProbe = Date.now() + 45000;
    const read = async () => {
      if (c.checking || this.current !== c) return;
      c.checking = true;
      try {
        const stats = await pc.stats!();
        if (this.current !== c) return;
        const q = monitor.sample(stats, c.relayPort);
        if (!q) return;
        c.quality = q;
        this.update(c);
        if (q.relay && Date.now() >= (c.nextProbe ?? 0)) this.probe(c);
        if (c.video && pc.adapt && q.level !== c.applied) {
          await pc.adapt(q.level);
          c.applied = q.level;
        }
      } catch {
        /* Stats and optional encoder controls must not end a call. */
      } finally {
        c.checking = false;
      }
    };
    c.poll = setInterval(read, 2000);
    read();
  }
  private async apply(c: Active<S>) {
    if (!c.pc || !c.pending || c.processing) return;
    c.processing = true;
    try {
      await c.pc.remote({
        type: c.caller ? 'answer' : 'offer',
        sdp: c.pending,
      });
      if (!c.caller && this.current === c) await this.describe(c, c.pc);
      c.negotiated = true;
      c.pending = undefined;
      c.processing = false;
    } catch {
      if (this.current === c) this.end(failed);
    }
  }
  private async describe(c: Active<S>, pc: Peer) {
    await pc.describe(c.caller, c.generation > 0);
    // Gather local ICE candidates before signalling, without STUN or TURN.
    for (let i = 0; i < 60 && this.current === c; i++) {
      const sdp = pc.local();
      // After an ICE restart the previous "complete" may still be visible
      // until the new gathering event arrives.
      if (sdp && (!c.generation || /^a=candidate:/m.test(sdp) || i === 59)) {
        if (sdp.length > 16000) throw Error('SDP');
        const ufrag = /^a=ice-ufrag:(\S+)/m.exec(sdp)?.[1];
        let outgoing = sdp;
        if (ufrag && this.media.allocate) {
          const id = c.id + '-' + c.generation;
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            const result = await Promise.race([
              this.media.allocate(c.peer, id, ufrag),
              new Promise<Allocation>(resolve => {
                timeout = setTimeout(() => resolve({}), 2000);
              }),
            ]);
            c.vpn = result.vpn;
            outgoing = withRelay(preferWifi(sdp, result.wifi), result.media);
            this.update(c);
          } catch {
            /* Direct calls also work with older owners. */
          } finally {
            clearTimeout(timeout);
          }
        }
        if (this.current !== c) return;
        this.emit(
          c,
          c.caller ? 'offer' : 'answer',
          outgoing.length <= 16000 ? outgoing : sdp,
        );
        return;
      }
      await new Promise<void>(resolve => setTimeout(resolve, 100));
    }
    if (this.current === c) this.end(failed);
  }
}
export function useCalls<S extends Stream>(
  media: Media<S>,
  send: Send,
  notice: (s: string) => void,
  session: string | undefined,
  members?: { id: string; online: boolean; noDM?: boolean }[],
) {
  const [view, set] = useState<View<S>>();
  const handlers = useRef({ send, notice, media });
  handlers.current = { send, notice, media };
  const [calls] = useState(
    () =>
      new Calls(
        {
          ...media,
          allocate: (...args) =>
            handlers.current.media.allocate?.(...args) ?? Promise.resolve({}),
        },
        (p, s) => handlers.current.send(p, s),
        set,
        t => handlers.current.notice(t),
      ),
  );
  useEffect(() => () => calls.end('', false), [calls, session]);
  useEffect(() => {
    if (
      calls.current &&
      (!session ||
        !members?.some(
          m => m.id === calls.current?.peer && m.online && !m.noDM,
        ))
    )
      calls.end('Собеседник вышел', false);
  }, [members, calls, session, view?.peer]);
  return { calls, view };
}
