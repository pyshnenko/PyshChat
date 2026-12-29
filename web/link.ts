import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import { once } from 'node:events';
import { check, record, id, integer } from '../src/protocol';

// A fresh, in-memory client certificate for each run. No Windows store or files.
const script = `
$ErrorActionPreference='Stop'
$key=[Security.Cryptography.ECDsaCng]::new(256)
$cert=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=PyshWeb',$key,[Security.Cryptography.HashAlgorithmName]::SHA256).CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-5),[DateTimeOffset]::Now.AddDays(1))
[Convert]::ToBase64String($cert.Export('Pfx',[Console]::In.ReadLine()))
`;
function createIdentity() {
  // Use stdin so the one-time password never appears in process arguments.
  const passphrase = randomBytes(32).toString('hex');
  const pfx = Buffer.from(
    execFileSync(
      process.env.SystemRoot +
        '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', input: passphrase + '\n' },
    ),
    'base64',
  );
  try {
    return createSecureContext({ pfx, passphrase, minVersion: 'TLSv1.2' });
  } finally {
    pfx.fill(0);
  }
}
const secureContext = createIdentity();
export const hash = (value: Buffer | string) =>
  createHash('sha256').update(value).digest('hex');
function fingerprint(cert: X509Certificate) {
  check(
    cert.publicKey.asymmetricKeyType === 'ec' && cert.verify(cert.publicKey),
  );
  return hash(cert.publicKey.export({ format: 'der', type: 'spki' }));
}
export type Address = {
  host: string;
  port: number;
  ownerId?: string;
  roomId?: string;
};
export class Link {
  private socket: TLSSocket;
  private chunks: AsyncIterator<Buffer>;
  private tail: Buffer = Buffer.alloc(0);
  constructor(private address: Address) {
    // Android Keystore uses self-signed certs. Verify SPKI and room before JOIN.
    this.socket = connect({
      ...address,
      secureContext,
      rejectUnauthorized: false,
    });
    this.socket.on('error', () => this.close());
    this.socket.setTimeout(12000, () => this.close());
    this.chunks = this.socket[Symbol.asyncIterator]();
  }
  close() {
    this.socket.destroy();
  }
  async hello() {
    await once(this.socket, 'secureConnect');
    const owner = fingerprint(this.socket.getPeerX509Certificate()!);
    const self = fingerprint(this.socket.getX509Certificate()!);
    const hello = await this.read();
    const room = id(hello.roomId);
    check(owner === hello.hostId && owner === hello.ownerId);
    if (
      (this.address.ownerId && owner !== this.address.ownerId) ||
      (this.address.roomId && room !== this.address.roomId)
    )
      throw new Error('PIN');
    this.address.ownerId = owner;
    this.address.roomId = room;
    return { self, code: hash(room + owner + self).slice(0, 10) };
  }
  async bytes(n: number) {
    const result = Buffer.alloc(n);
    for (let pos = 0; pos < n; ) {
      if (!this.tail.length) {
        const part = await this.chunks.next();
        check(!part.done);
        this.tail = part.value;
      }
      const count = this.tail.copy(result, pos);
      pos += count;
      this.tail = this.tail.subarray(count);
    }
    return result;
  }
  async read() {
    const n = integer((await this.bytes(4)).readUInt32BE(), 1, 65536);
    const packet = record(JSON.parse((await this.bytes(n)).toString()));
    check(packet.v === 1);
    return packet;
  }
  write(data: Buffer) {
    this.socket.write(data);
  }
  async request(data: object) {
    const payload = Buffer.from(JSON.stringify({ ...data, v: 1 }));
    check(payload.length <= 65536);
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32BE(payload.length);
    this.write(Buffer.concat([prefix, payload]));
    return this.read();
  }
}
