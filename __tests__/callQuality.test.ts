import { Monitor, withRelay, preferWifi, encoding } from '../src/callQuality';

test('preserves fingerprints, keeps host candidates and adds just one BUNDLE backup', () => {
  const sdp =
    'm=audio 9 RTP\r\na=fingerprint:sha-256 AB:CD\r\na=candidate:1 1 udp 2122260223 192.168.1.2 53000 typ host\r\na=end-of-candidates\r\nm=video 9 RTP\r\n';
  const wifi = preferWifi(sdp, ['192.168.1.2']);
  expect(wifi).toContain('udp 2130706431');
  expect(preferWifi(sdp, ['10.1.1.2'])).toBe(sdp);
  expect(withRelay(sdp, undefined)).toBe(sdp);
  expect(withRelay(sdp, { host: 'host\r\na=bad', port: 5 })).toBe(sdp);
  const out = withRelay(wifi, { host: '192.168.1.1', port: 40000 });
  expect(out.match(/typ relay/g)).toHaveLength(1);
  expect(out.replace(/^a=candidate:pyshbackup.*\r\n/m, '')).toBe(wifi);
});

test('selected pair overrides an old nomination; uses interval loss and send rate', () => {
  const monitor = new Monitor();
  function read(n: number, rtt: number, loss = 0) {
    return monitor.sample(
      [
        { id: 't', type: 'transport', selectedCandidatePairId: 'live' },
        {
          id: 'old',
          type: 'candidate-pair',
          nominated: true,
          state: 'succeeded',
          remoteCandidateId: 'x',
        },
        {
          id: 'live',
          type: 'candidate-pair',
          remoteCandidateId: 'remote',
          currentRoundTripTime: rtt,
        },
        {
          id: 'remote',
          type: 'remote-candidate',
          candidateType: n === 0 ? 'relay' : 'host',
        },
        {
          id: 'in',
          type: 'inbound-rtp',
          packetsReceived: 100 * n,
          packetsLost: loss,
        },
        { id: 'out', type: 'outbound-rtp', bytesSent: 25000 * n },
      ],
      undefined,
      2000 * n,
    );
  }
  expect(read(0, 0.01)).toMatchObject({ relay: true, level: 'normal' });
  expect(read(1, 0.4)).toMatchObject({
    relay: false,
    rate: 100,
    rtt: 400,
    level: 'low',
  });
  expect(read(2, 0.05, 25)).toMatchObject({ level: 'audio', loss: 20 });
  expect(encoding('audio').active).toBe(false);
  const levels = [3, 4, 5, 6, 7, 8].map(i => read(i, 0.01, 25)?.level);
  expect(levels).toEqual(['audio', 'audio', 'low', 'low', 'low', 'normal']);
  expect(encoding('normal').active).toBe(true);
  expect(monitor.sample([])).toBeUndefined();
});
