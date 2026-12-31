export type Level = 'normal' | 'low' | 'audio';
export type Quality = {
  relay: boolean;
  rtt?: number;
  loss?: number;
  rate?: number;
  level: Level;
};
export type Allocation = {
  media?: { host: string; port: number };
  vpn?: boolean;
  wifi?: string[];
};
// Prefer existing Wi-Fi host candidates only. Never bind around an OS VPN.
export function preferWifi(sdp: string, wifi?: string[]) {
  if (!wifi?.length) return sdp;
  return sdp.replace(
    /^(a=candidate:\S+ 1 udp )(\d+)( (\S+) \d+ typ host\b)/gim,
    (line, base, priority, rest, ip) =>
      wifi.includes(ip)
        ? base + Math.max(Number(priority), 2130706431) + rest
        : line,
  );
}
export function withRelay(sdp: string, media: Allocation['media']) {
  if (
    !media ||
    !Number.isInteger(media.port) ||
    media.port < 1 ||
    media.port > 65535 ||
    !/^[\da-fA-F.:]+$/.test(media.host)
  )
    return sdp;
  // BUNDLE: only the first audio transport needs a backup address.
  const candidate =
    'a=candidate:pyshbackup 1 udp 16777215 ' +
    media.host +
    ' ' +
    media.port +
    ' typ relay raddr 0.0.0.0 rport 0\r\n';
  return sdp.replace(/^(m=audio [^\n]+\n)/m, '$1' + candidate);
}
type Stat = {
  type: string;
  id: string;
  selectedCandidatePairId?: string;
  nominated?: boolean;
  state?: string;
  currentRoundTripTime?: number;
  remoteCandidateId?: string;
  candidateType?: string;
  packetsReceived?: number;
  packetsLost?: number;
  fractionLost?: number;
  kind?: string;
  bytesSent?: number;
  port?: number;
};
export type Report = { forEach(fn: (value: Stat) => void): void };
export class Monitor {
  private previous?: {
    time: number;
    bytes: number;
    received: number;
    lost: number;
  };
  private level: Level = 'normal';
  private good = 0;
  sample(
    report: Report,
    relayPort?: number,
    time = Date.now(),
  ): Quality | undefined {
    const rows: Stat[] = [];
    report.forEach(r => rows.push(r));
    const selected = rows.find(
      r => r.type === 'transport' && r.selectedCandidatePairId,
    )?.selectedCandidatePairId;
    const pair = rows.find(
      r =>
        r.type === 'candidate-pair' &&
        (selected ? r.id === selected : r.nominated && r.state === 'succeeded'),
    );
    if (!pair) return;
    const remote = rows.find(r => r.id === pair.remoteCandidateId);
    if (!remote) return;
    let received = 0,
      lost = 0,
      bytes = 0,
      loss: number | undefined;
    for (const row of rows) {
      if (row.type === 'inbound-rtp') {
        received += row.packetsReceived ?? 0;
        lost += row.packetsLost ?? 0;
      }
      if (row.type === 'outbound-rtp') bytes += row.bytesSent ?? 0;
      if (
        row.type === 'remote-inbound-rtp' &&
        row.fractionLost !== undefined &&
        !(this.level === 'audio' && row.kind === 'video')
      )
        loss = Math.max(loss ?? 0, row.fractionLost * 100);
    }
    const before = this.previous;
    this.previous = { time, bytes, received, lost };
    const rate =
      before && time > before.time && bytes >= before.bytes
        ? Math.round(((bytes - before.bytes) * 8) / (time - before.time))
        : undefined;
    if (before && received >= before.received) {
      const dropped = Math.max(0, lost - before.lost);
      const total = received - before.received + dropped;
      if (total >= 10) loss = Math.max(loss ?? 0, (100 * dropped) / total);
    }
    const rtt =
      pair.currentRoundTripTime === undefined
        ? undefined
        : Math.round(pair.currentRoundTripTime * 1000);
    const critical = (loss ?? 0) >= 15 || (rtt ?? 0) >= 800;
    const poor = (loss ?? 0) >= 5 || (rtt ?? 0) >= 350;
    if (poor) {
      this.good = 0;
      if (critical) this.level = 'audio';
      else if (this.level === 'normal') this.level = 'low';
    } else if ((loss !== undefined || rtt !== undefined) && ++this.good >= 3) {
      this.level = this.level === 'audio' ? 'low' : 'normal';
      this.good = 0;
    }
    return {
      relay:
        remote.candidateType === 'relay' ||
        (relayPort !== undefined && remote.port === relayPort),
      rtt,
      loss,
      rate,
      level: this.level,
    };
  }
}
export function qualityLabel(q: Quality, recovering: boolean, video: boolean) {
  if (recovering || q.level !== 'normal')
    return (
      '🔴 Нестабильная связь' +
      (video && q.level === 'audio' ? ' · Только звук' : '')
    );
  return q.relay ? '🟡 Через владельца комнаты' : '🟢 Напрямую';
}
export function details(q: Quality) {
  return [
    q.relay ? 'Через владельца комнаты' : 'Напрямую',
    'Задержка: ' + (q.rtt === undefined ? '—' : q.rtt + ' мс'),
    'Потери: ' + (q.loss === undefined ? '—' : q.loss.toFixed(1) + ' %'),
    'Отправка: ' + (q.rate === undefined ? '—' : q.rate + ' кбит/с'),
  ].join('\n');
}
export function encoding(level: Level) {
  return {
    active: level !== 'audio',
    maxBitrate: level === 'normal' ? 1400000 : 220000,
    scaleResolutionDownBy: level === 'normal' ? 1 : 2,
  };
}
