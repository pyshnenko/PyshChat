import { key, received, type Item, type Member } from './messages';
import { check } from '../src/protocol';
type Signal = { request: true } | RTCSessionDescriptionInit;
type State = 'connecting' | 'direct' | 'relay';
const limit = 128 * 1024 * 1024;
type Connection = {
  pc: RTCPeerConnection;
  channel?: RTCDataChannel;
  timer: number;
  offered: Map<string, Blob>;
  sending?: boolean;
  download?: {
    item: Item;
    parts: ArrayBuffer[];
    size: number;
    done: (blob: Blob) => void;
    fail: () => void;
  };
};
export class Direct {
  private links = new Map<string, Connection>();
  constructor(
    private self: string,
    private member: (id: string) => Member | undefined,
    private signal: (id: string, value: Signal) => void,
    private status: (peer: string, state: State) => void,
    private receive: (item: Item) => void,
  ) {}
  close(id?: string) {
    if (!id) {
      for (const k of this.links.keys()) this.close(k);
      return;
    }
    const link = this.links.get(id);
    if (!link) return;
    this.links.delete(id);
    clearTimeout(link.timer);
    link.download?.fail();
    link.pc.close();
    this.status(id, 'relay');
  }
  ready(id: string) {
    return this.links.get(id)?.channel?.readyState === 'open';
  }
  start(id: string) {
    if (this.links.has(id) || !this.member(id)?.browser) return;
    if (typeof RTCPeerConnection === 'undefined') {
      this.status(id, 'relay');
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.status(id, 'connecting');
    const link: Connection = {
      pc,
      timer: window.setTimeout(() => this.close(id), 9000),
      offered: new Map(),
    };
    this.links.set(id, link);
    const fail = () => {
      if (this.links.get(id) === link) this.close(id);
    };
    pc.onconnectionstatechange = () => {
      if (['closed', 'failed', 'disconnected'].includes(pc.connectionState))
        fail();
    };
    const attach = (ch: RTCDataChannel) => {
      if (link.channel) {
        ch.close();
        return;
      }
      link.channel = ch;
      ch.binaryType = 'arraybuffer';
      ch.onopen = () => {
        clearTimeout(link.timer);
        this.status(id, 'direct');
      };
      ch.onclose = fail;
      ch.onerror = fail;
      ch.onmessage = e => {
        try {
          const peer = this.member(id);
          check(peer?.browser);
          if (typeof e.data === 'string') {
            check(e.data.length < 24000);
            const raw = JSON.parse(e.data);
            if (raw.fetch) {
              const file = link.offered.get(raw.fetch);
              if (!file || link.sending) {
                ch.send(JSON.stringify({ unavailable: true }));
                return;
              }
              link.sending = true;
              this.stream(link, ch, raw.fetch, file)
                .catch(fail)
                .finally(() => {
                  link.sending = false;
                });
            } else if (raw.unavailable) link.download?.fail();
            else {
              const item = received(raw, peer);
              check(!item.size || item.size <= limit);
              this.receive(item);
            }
          } else {
            const pending = link.download;
            check(
              pending &&
                pending.item.size &&
                e.data instanceof ArrayBuffer &&
                e.data.byteLength > 0,
            );
            pending.size += e.data.byteLength;
            check(
              pending.size <= pending.item.size && pending.parts.length < 8192,
            );
            pending.parts.push(e.data);
            if (pending.size === pending.item.size)
              pending.done(new Blob(pending.parts));
          }
        } catch {
          fail();
        }
      };
    };
    pc.ondatachannel = e => attach(e.channel);
    if (this.self < id) {
      attach(pc.createDataChannel('pysh'));
      this.describe(id, link).catch(fail);
    } else this.signal(id, { request: true });
  }
  private async describe(id: string, link: Connection) {
    const pc = link.pc;
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== 'complete')
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 2000);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timer);
            resolve();
          }
        };
      });
    if (this.links.get(id) === link && pc.localDescription)
      this.signal(id, pc.localDescription.toJSON());
  }
  async accept(id: string, signal: Signal) {
    if (!this.member(id)?.browser) return;
    try {
      this.start(id);
      const link = this.links.get(id);
      if (!link || 'request' in signal) return;
      check(signal.type === (this.self < id ? 'answer' : 'offer'));
      await link.pc.setRemoteDescription(signal);
      if (signal.type === 'offer') await this.describe(id, link);
    } catch {
      this.close(id);
    }
  }
  private async stream(
    link: Connection,
    ch: RTCDataChannel,
    id: string,
    file: Blob,
  ) {
    for (let pos = 0; pos < file.size; pos += 32768) {
      while (ch.bufferedAmount > 524288) {
        check(ch.readyState === 'open');
        await new Promise(r => setTimeout(r, 25));
      }
      if (!link.offered.has(id)) {
        ch.send(JSON.stringify({ unavailable: true }));
        return;
      }
      ch.send(await file.slice(pos, pos + 32768).arrayBuffer());
    }
  }
  async download(item: Item) {
    const link = this.links.get(item.chat),
      ch = link?.channel;
    check(link && ch?.readyState === 'open' && !link.download);
    const blob = await new Promise<Blob>((resolve, reject) => {
      const timer = window.setTimeout(() => this.close(item.chat), 120000);
      const finish = () => {
        clearTimeout(timer);
        link.download = undefined;
      };
      link.download = {
        item,
        size: 0,
        parts: [],
        done: value => {
          finish();
          resolve(value);
        },
        fail: () => {
          finish();
          reject(Error('Файл недоступен'));
        },
      };
      ch.send(JSON.stringify({ fetch: key(item) }));
    });
    const hash = await crypto.subtle.digest(
      'SHA-256',
      await blob.arrayBuffer(),
    );
    check(
      Array.from(new Uint8Array(hash), n =>
        n.toString(16).padStart(2, '0'),
      ).join('') === item.version,
    );
    return blob;
  }
  async send(item: Item) {
    const link = this.links.get(item.chat),
      ch = link?.channel;
    check(link && ch?.readyState === 'open');
    const { file, ...payload } = item;
    ch.send(JSON.stringify(payload));
    if (item.change === 'delete' && item.target)
      link.offered.delete(item.target);
    if (file) {
      link.offered.set(key(item), file);
      if (link.offered.size > 300)
        link.offered.delete(link.offered.keys().next().value!);
    }
  }
}
