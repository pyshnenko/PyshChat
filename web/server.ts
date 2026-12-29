import { spawn } from 'node:child_process';
import { endpoint } from '../src/direct';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { readFileSync, createWriteStream } from 'node:fs';
import { open, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { Link, Address } from './link';
import {
  check,
  integer,
  invitation,
  string,
  Message,
  record,
} from '../src/protocol';
import { incoming, joinResult } from '../src/client';

const secret = randomBytes(32).toString('hex');
const block = 512 * 1024;
type Item = Message & { row: number; key: string };
class Session {
  attempt = randomUUID();
  self = '';
  code = '';
  status = 'Подключение…';
  title = '';
  online = 0;
  active = false;
  closed = false;
  after = 0;
  read = 0;
  busy = false;
  links = new Set<Link>();
  items = new Map<string, Item>();
  queue: Message[] = [];
  constructor(public address: Address, public name: string) {}
  link() {
    check(!this.closed);
    const l = new Link(this.address);
    this.links.add(l);
    return l;
  }
  drop(l: Link) {
    this.links.delete(l);
    l.close();
  }
  stop(status: string) {
    this.closed = true;
    this.active = false;
    this.status = status;
    this.items.clear();
    this.queue = [];
    this.links.forEach(l => l.close());
  }
  project(m: Message, row: number) {
    const key = m.sender + ':' + m.messageId;
    if (m.interaction) return;
    if (m.change && m.target) {
      const original = this.items.get(m.target);
      if (m.change === 'delete') this.items.delete(m.target);
      else if (original && original.sender === m.sender) {
        original.text = m.text;
        original.edited = true;
      }
    } else if (!m.deleted) this.items.set(key, { ...m, row, key });
    if (this.items.size > 300)
      this.items.delete(this.items.keys().next().value!);
  }
  async loop() {
    while (!this.closed) {
      const l = this.link();
      try {
        const identity = await l.hello();
        this.self = identity.self;
        this.code = identity.code;
        while (!this.closed) {
          const decision = joinResult(
            await l.request({
              op: 'JOIN',
              attempt: this.attempt,
              name: this.name,
            }),
          );
          if (decision.stop) return this.stop(decision.status);
          if (decision.admitted) break;
          this.status = decision.status;
          await wait(1500);
        }
        while (!this.closed) {
          const m = this.queue[0];
          const raw = await l.request({
            op: 'SYNC',
            attempt: this.attempt,
            after: this.after,
            read: this.read,
            message: m,
          });
          if (raw.state === 'removed')
            return this.stop('Вас удалили из группы');
          const room = record(raw.room);
          check(Array.isArray(room.members));
          // Group-only client: never connect to or retain peer endpoints.
          for (const member of room.members) delete record(member).endpoint;
          const data = incoming(raw);
          check('room' in data && data.room);
          this.active = true;
          this.status = 'В сети';
          this.title = data.room.title;
          this.online = data.room.members.filter(x => x.online).length;
          if (m) this.queue.shift();
          if (data.message) {
            check(data.row > this.after);
            this.project(data.message, data.row);
            this.after = data.row;
          } else await wait(850);
        }
      } catch (e) {
        if (this.closed) return;
        if (e instanceof Error && e.message === 'PIN')
          return this.stop(
            'Ключ или комната изменились. Проверьте приглашение.',
          );
        this.active = false;
        this.status = 'Нет связи · повторяем подключение…';
        await wait(3000);
      } finally {
        this.drop(l);
      }
    }
  }
  async transfer(req: IncomingMessage, res: ServerResponse) {
    check(this.active && !this.busy);
    this.busy = true;
    const l = this.link();
    let dir: string | undefined;
    try {
      await l.hello();
      const digest = createHash('sha256');
      if (req.url === '/download') {
        const item = this.items.get(String(req.headers['x-key']));
        check(item?.version && item.size);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', item.size);
        for (let pos = 0; pos < item.size; pos += block) {
          check(this.active && !res.destroyed && this.items.has(item.key));
          const ack = await l.request({
            op: 'GET',
            attempt: this.attempt,
            key: item.key,
            version: item.version,
            pos,
          });
          check(ack.version === item.version && ack.pos === pos);
          const bytes = await l.bytes(Math.min(block, item.size - pos));
          digest.update(bytes);
          if (pos + bytes.length === item.size)
            check(digest.digest('hex') === item.version);
          if (!res.write(bytes))
            await once(res, 'drain', { signal: AbortSignal.timeout(15000) });
        }
        res.end();
        return;
      }
      const size = integer(Number(req.headers['content-length']), 1, 2 ** 31);
      const text = string(
        decodeURIComponent(String(req.headers['x-name'])),
        200,
      );
      dir = await mkdtemp(join(tmpdir(), 'pysh-'));
      const path = join(dir, 'upload');
      await pipeline(
        req,
        async function* (source) {
          for await (const chunk of source) {
            check(!res.destroyed);
            digest.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(path, { flags: 'wx' }),
      );
      const version = digest.digest('hex');
      const message = {
        version,
        size,
        text,
        messageId: randomUUID(),
        sentAt: Date.now(),
      };
      const file = await open(path, 'r');
      try {
        // Reopen after staging: the room times out idle TLS sockets.
        this.drop(l);
        const upload = this.link();
        try {
          await upload.hello();
          let ack = await upload.request({
            op: 'PUT',
            attempt: this.attempt,
            message,
          });
          for (let pos = 0; ; ) {
            check(
              this.active &&
                !res.destroyed &&
                ack.pos === pos &&
                ack.version === version,
            );
            if (pos === size) break;
            const bytes = Buffer.alloc(Math.min(block, size - pos));
            check(
              (await file.read(bytes, 0, bytes.length, pos)).bytesRead ===
                bytes.length,
            );
            upload.write(bytes);
            pos += bytes.length;
            ack = await upload.read();
          }
          res.end('{}');
        } finally {
          this.drop(upload);
        }
      } finally {
        await file.close();
      }
    } finally {
      this.drop(l);
      this.busy = false;
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  }
}
let session: Session | undefined;
let lastSeen = Date.now();
let origin = '';
const assets = new Map([
  ['/', 'index.html'],
  ['/app.js', 'app.js'],
  ['/style.css', 'style.css'],
]);
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    check('http://' + req.headers.host === origin);
    const asset = assets.get(req.url ?? '');
    if (req.method === 'GET' && asset) {
      res.setHeader(
        'Content-Type',
        asset.endsWith('html')
          ? 'text/html; charset=utf-8'
          : asset.endsWith('js')
          ? 'text/javascript'
          : 'text/css',
      );
      res.end(readFileSync(join(__dirname, asset)));
      return;
    }
    check(
      req.method === 'POST' &&
        req.headers.origin === origin &&
        req.headers['x-session'] === secret,
    );
    lastSeen = Date.now();
    if (req.url === '/upload' || req.url === '/download') {
      check(session);
      await session.transfer(req, res);
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    for await (const part of req) {
      body += part;
      check(body.length <= 20000);
    }
    const data = record(JSON.parse(body));
    if (req.url === '/join') {
      check(!session || session.closed);
      const raw = string(data.address, 1024).trim();
      const [host, port] = raw.split(':');
      const addr = raw.startsWith('{')
        ? invitation(JSON.parse(raw))
        : { host, port: integer(Number(port ?? 48573), 1, 65535) };
      check(
        isIPv4(addr.host) &&
          (raw.startsWith('{') || raw.split(':').length <= 2),
      );
      if (addr.host !== '127.0.0.1')
        endpoint({ address: addr.host, port: addr.port });
      const name = string(data.name, 40).trim();
      const current = new Session(addr, name);
      session = current;
      void current.loop().catch(() => current.stop('Ошибка соединения'));
    } else if (req.url === '/leave') {
      session?.stop('Вы вышли');
      session = undefined;
    } else if (req.url === '/send') {
      check(session?.active && session.queue.length < 20);
      const text = string(data.text, 3000).trim();
      session.queue.push({
        messageId: randomUUID(),
        sender: session.self,
        name: session.name,
        text,
        sentAt: Date.now(),
      });
    } else check(req.url === '/state');
    const s = session;
    if (s?.active && data.attempt === s.attempt && data.read)
      s.read = Math.max(s.read, integer(data.read, 0, s.after));
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify(
        s
          ? {
              attempt: s.attempt,
              status: s.status,
              title: s.title,
              online: s.online,
              code: s.code,
              active: s.active,
              closed: s.closed,
              self: s.self,
              after: s.after,
              pending: s.queue.length,
              items: s.active ? [...s.items.values()] : [],
            }
          : {},
      ),
    );
  } catch {
    if (res.headersSent) res.destroy();
    else {
      res.statusCode = 400;
      res.end('{}');
    }
  }
});
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  check(address && typeof address !== 'string');
  origin = 'http://127.0.0.1:' + address.port;
  const url = origin + '/#' + secret;
  if (process.argv.includes('--open')) {
    spawn(
      process.env.SystemRoot + '\\System32\\rundll32.exe',
      ['url.dll,FileProtocolHandler', url],
      { windowsHide: true },
    );
  } else console.log(url);
});
setInterval(() => {
  if (!session?.busy && Date.now() - lastSeen > 180000) {
    session?.stop('Сеанс завершён');
    process.exit();
  }
}, 15000);
