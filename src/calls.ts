import { useEffect, useRef, useState } from 'react';

type Kind = 'invite' | 'accept' | 'offer' | 'answer' | 'end' | 'busy';
export type Signal = { id: string; kind: Kind; video: boolean; sdp?: string };
type Stream = {
  getTracks(): { kind: string; enabled: boolean; stop(): void }[];
  release?: () => void;
};
type Description = { type: 'offer' | 'answer'; sdp: string };
export type Peer = {
  close(): void;
  describe(offer: boolean): Promise<void>;
  remote(description: Description): Promise<void>;
  local(): string | undefined;
};
export type Media<S extends Stream> = {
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
};
type Send = (peer: string, data: Signal) => Promise<void>;
function release(stream: Stream) {
  if (stream.release) stream.release();
  else stream.getTracks().forEach(t => t.stop());
}
const failed =
  'Нет прямой связи для звонка. Проверьте Wi-Fi и доступ к локальной сети через VPN.';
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
    this.send(c.peer, { id: c.id, video: c.video, kind, sdp }).catch(() => {
      if (this.current === c) this.end('Не удалось передать вызов', false);
    });
  }
  end(text = '', notify = true) {
    const c = this.current;
    if (!c) return;
    this.current = undefined;
    clearTimeout(this.timeout);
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
    const { id, kind, video, sdp } = value as Signal;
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
      c.phase !== 'connecting' ||
      kind !== (c.caller ? 'answer' : 'offer') ||
      c.pending ||
      c.processing
    )
      return;
    if (
      typeof sdp !== 'string' ||
      sdp.length > 16000 ||
      !/^m=audio /m.test(sdp) ||
      (!video && /^m=video /m.test(sdp))
    )
      return this.end(failed);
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
            c.started ??= Date.now();
            c.phase = 'live';
            this.update(c);
          } else if (state === 'failed' || state === 'closed') this.end(failed);
          else if (state === 'disconnected' && c.phase === 'live') {
            c.phase = 'recovering';
            this.update(c);
            this.limit(c, 15000, failed);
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
  private async apply(c: Active<S>) {
    if (!c.pc || !c.pending || c.processing) return;
    c.processing = true;
    try {
      await c.pc.remote({
        type: c.caller ? 'answer' : 'offer',
        sdp: c.pending,
      });
      if (!c.caller && this.current === c) await this.describe(c, c.pc);
    } catch {
      if (this.current === c) this.end(failed);
    }
  }
  private async describe(c: Active<S>, pc: Peer) {
    await pc.describe(c.caller);
    // Gather local ICE candidates before signalling, without STUN or TURN.
    for (let i = 0; i < 60 && this.current === c; i++) {
      const sdp = pc.local();
      if (sdp) {
        if (sdp.length > 16000) throw Error('SDP');
        this.emit(c, c.caller ? 'offer' : 'answer', sdp);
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
  const handlers = useRef({ send, notice });
  handlers.current = { send, notice };
  const [calls] = useState(
    () =>
      new Calls(
        media,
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
