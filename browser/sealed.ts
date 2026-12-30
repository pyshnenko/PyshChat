import { check, fingerprint, message } from '../src/protocol';
import { key, type Item, type Member } from './messages';
const utf = new TextEncoder();
const encode = (value: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(value)));
const decode = (value: string) =>
  Uint8Array.from(atob(value), s => s.charCodeAt(0));
const chunk = 524288;
const curve = { name: 'ECDH', namedCurve: 'P-256' };
export async function identity() {
  const keys = await crypto.subtle.generateKey(curve, false, ['deriveBits']);
  return {
    privateKey: keys.privateKey,
    spki: encode(await crypto.subtle.exportKey('spki', keys.publicKey)),
  };
}
export async function session(
  local: Awaited<ReturnType<typeof identity>>,
  self: string,
  remote: Member,
) {
  const other = fingerprint(remote.id);
  check(self !== other && remote.spki);
  const pub = await crypto.subtle.importKey(
    'spki',
    decode(remote.spki),
    curve,
    false,
    [],
  );
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pub },
    local.privateKey,
    256,
  );
  const context = [
    'PyshChat-1',
    ...[fingerprint(self) + ':' + local.spki, other + ':' + remote.spki].sort(),
  ].join('|');
  const salt = await crypto.subtle.digest('SHA-256', utf.encode(context));
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, [
    'deriveKey',
  ]);
  const aes = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf.encode('messages') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const code = Array.from(new Uint8Array(salt).slice(0, 8), n =>
    n.toString(16).padStart(2, '0'),
  )
    .join('')
    .match(/.{4}/g)!
    .join(' ');
  async function seal(data: ArrayBuffer, aad: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: utf.encode(aad) },
      aes,
      data,
    );
    const result = new Uint8Array(12 + cipher.byteLength);
    result.set(iv);
    result.set(new Uint8Array(cipher), 12);
    return result.buffer;
  }
  async function open(bytes: ArrayBuffer, aad: string) {
    return crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.slice(0, 12),
        additionalData: utf.encode(aad),
      },
      aes,
      bytes.slice(12),
    );
  }
  async function unpack(box: string, aad: string) {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        await open(decode(box).buffer, aad),
      ),
    );
  }
  const seen = new Set<string>();
  return {
    code,
    spki: remote.spki,
    async pack(data: object, aad: string) {
      return encode(await seal(utf.encode(JSON.stringify(data)).buffer, aad));
    },
    unpack,
    async read(m: Item, ownName: string): Promise<Item | undefined> {
      check(m.sender === self || m.sender === other);
      const event = key(m);
      if (seen.has(event)) return;
      const raw = await unpack(m.text, 'msg:' + key(m));
      check(raw.messageId === m.messageId);
      if (m.version) {
        check(
          raw.size > 0 &&
            raw.size + 28 * Math.ceil(raw.size / chunk) === m.size,
        );
        raw.version = m.version;
      } else check(raw.size === undefined && !raw.version);
      const item = message(
        raw,
        m.sender,
        m.sender === self ? ownName : remote.name,
      );
      check(
        item.interaction !== 'pin' &&
          (!item.change || item.target?.startsWith(m.sender + ':')),
      );
      if (seen.has(event)) return;
      seen.add(event);
      return { ...item, chat: other };
    },
    async file(
      blob: Blob,
      id: string,
      size: number,
      encrypt: boolean,
      signal: AbortSignal,
    ) {
      const parts: ArrayBuffer[] = [];
      const count = Math.ceil(size / chunk);
      check(
        size > 0 &&
          size <= 2 ** 31 &&
          blob.size === size + (encrypt ? 0 : 28 * count),
      );
      for (let i = 0; i < count; i++) {
        signal.throwIfAborted();
        const width = chunk + (encrypt ? 0 : 28);
        const data = await blob.slice(i * width, (i + 1) * width).arrayBuffer();
        parts.push(
          await (encrypt ? seal : open)(
            data,
            'file:' + id + ':' + size + ':' + i,
          ),
        );
      }
      return new Blob(parts);
    },
  };
}
export type Session = Awaited<ReturnType<typeof session>>;
