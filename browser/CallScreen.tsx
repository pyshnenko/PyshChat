import { useEffect, useRef, useState } from 'react';
import { useDuration, labels, useCalls, type Media } from '../src/calls';
export const media: Media<MediaStream> = {
  capture: video => navigator.mediaDevices.getUserMedia({ audio: true, video }),
  connect(stream, remote, status) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    try {
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      pc.addEventListener('track', event => {
        if (event.streams[0]) remote(event.streams[0]);
      });
      pc.addEventListener('connectionstatechange', () =>
        status(pc.connectionState),
      );
      return {
        close: () => pc.close(),
        remote: d => pc.setRemoteDescription(d),
        async describe(offer) {
          await pc.setLocalDescription(
            offer ? await pc.createOffer() : await pc.createAnswer(),
          );
        },
        local: () =>
          pc.iceGatheringState === 'complete'
            ? pc.localDescription?.sdp
            : undefined,
      };
    } catch (error) {
      pc.close();
      throw error;
    }
  },
};
function Playback({
  stream,
  local = false,
}: {
  stream: MediaStream;
  local?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, set] = useState(false);
  useEffect(() => {
    const v = ref.current!;
    v.srcObject = stream;
    v.play().catch(() => set(true));
    return () => {
      v.srcObject = null;
    };
  }, [stream]);
  return (
    <>
      <video
        ref={ref}
        playsInline
        autoPlay
        muted={local}
        className={local ? 'preview' : 'remote'}
      />
      {blocked && (
        <button onClick={() => ref.current?.play().then(() => set(false))}>
          Включить звук
        </button>
      )}
    </>
  );
}
export function CallScreen({
  name,
  view,
  calls,
}: ReturnType<typeof useCalls<MediaStream>> & { name?: string }) {
  const elapsed = useDuration(view?.started);
  if (!view) return null;
  const { phase, local, remote, video, hidden, muted } = view;
  return (
    <section
      className={'voice-call ' + (video ? 'video' : 'audio')}
      role="dialog"
      aria-modal="true"
    >
      <h2>{name}</h2>
      <span>
        {video ? 'Видеозвонок' : 'Аудиозвонок'} · {labels[phase]}
        {elapsed}
      </span>
      <div>
        {remote && <Playback stream={remote} />}
        {video && local && !hidden && <Playback stream={local} local />}
      </div>
      <footer>
        {phase === 'incoming' && (
          <button onClick={() => calls.accept()}>Принять</button>
        )}
        {local && (
          <button onClick={() => calls.toggle('audio')}>
            {muted ? 'Вкл.' : 'Выкл.'} микрофон
          </button>
        )}
        {local && video && (
          <button onClick={() => calls.toggle('video')}>
            {hidden ? 'Вкл.' : 'Выкл.'} камеру
          </button>
        )}
        <button className="hangup" onClick={() => calls.end()}>
          {phase === 'incoming' ? 'Отклонить' : 'Завершить'}
        </button>
      </footer>
    </section>
  );
}
