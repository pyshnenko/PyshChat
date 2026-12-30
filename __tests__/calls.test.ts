import { duration, Calls, type Signal } from '../src/calls';

const invite: Signal = { id: 'session-1', kind: 'invite', video: false };
function fixture() {
  const track = { enabled: true, kind: 'audio', stop: jest.fn() };
  const stream = { getTracks: () => [track] };
  const capture = jest.fn(async () => stream);
  const pc = {
    remote: jest.fn(async () => {}),
    describe: jest.fn(async () => {}),
    close: jest.fn(),
    local: () => 'm=audio 9 RTP',
  };
  const send = jest.fn(async (_peer: string, _signal: Signal) => {});
  const notice = jest.fn();
  let status: (s: string) => void = jest.fn();
  const calls = new Calls(
    {
      capture,
      connect: (_s, _r, state) => {
        status = state;
        return pc;
      },
    },
    send,
    jest.fn(),
    notice,
  );
  return {
    track,
    stream,
    capture,
    pc,
    send,
    notice,
    calls,
    state: (s: string) => status(s),
  };
}
test('consent, busy, authenticated peer, duplicate invite and no camera upgrade', async () => {
  const { calls, capture, pc, send, track } = fixture();
  calls.receive('a', invite);
  calls.receive('a', invite);
  calls.receive('b', invite);
  expect(send).toHaveBeenCalledWith('b', { ...invite, kind: 'busy' });
  calls.receive('a', { ...invite, kind: 'offer', sdp: 'm=audio 9' });
  expect(capture).not.toHaveBeenCalled();
  calls.accept();
  await Promise.resolve();
  expect(capture).toHaveBeenCalledWith(false);
  calls.receive('b', { ...invite, kind: 'end' });
  expect(track.stop).not.toHaveBeenCalled();
  calls.receive('a', {
    ...invite,
    kind: 'offer',
    sdp: 'm=audio 9\r\nm=video 9',
  });
  expect(pc.remote).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(pc.close).toHaveBeenCalledTimes(1);
  calls.receive('a', invite);
  expect(calls.current).toBeUndefined();
});
test('late microphone permission after hangup does not leak a track', async () => {
  const { calls, track, pc } = fixture();
  calls.receive('a', invite);
  calls.accept();
  calls.end();
  await Promise.resolve();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(pc.describe).not.toHaveBeenCalled();
});
test('answer once even if offer arrives before microphone access', async () => {
  const { calls, send, track, pc } = fixture();
  calls.receive('a', invite);
  calls.accept();
  const offer = { ...invite, kind: 'offer', sdp: 'm=audio 9' };
  calls.receive('a', offer);
  calls.receive('a', offer);
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  expect(pc.remote).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith('a', {
    ...invite,
    kind: 'answer',
    sdp: pc.local(),
  });
  calls.toggle('audio');
  expect(track.enabled).toBe(false);
  calls.receive('a', { ...invite, kind: 'end' });
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(calls.current).toBeUndefined();
});
test('timeout and mismatched acceptance do not open media', () => {
  jest.useFakeTimers();
  try {
    const { calls, capture, send } = fixture();
    calls.dial('a', true);
    calls.receive('a', { ...invite, kind: 'accept', video: true });
    jest.advanceTimersByTime(35000);
    expect(capture).not.toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ kind: 'end' }),
    );
    expect(calls.current).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});

test('short disconnect preserves media and elapsed time, prolonged loss closes it', async () => {
  jest.useFakeTimers();
  try {
    const { calls, state, track } = fixture();
    calls.receive('a', invite);
    calls.accept();
    await Promise.resolve();
    state('connected');
    const start = calls.current?.started;
    state('disconnected');
    expect(calls.current?.phase).toBe('recovering');
    jest.advanceTimersByTime(6000);
    state('connected');
    jest.advanceTimersByTime(10000);
    expect(calls.current?.started).toBe(start);
    expect(track.stop).not.toHaveBeenCalled();
    state('disconnected');
    jest.advanceTimersByTime(15000);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(duration(83)).toBe('01:23');
  } finally {
    jest.useRealTimers();
  }
});
