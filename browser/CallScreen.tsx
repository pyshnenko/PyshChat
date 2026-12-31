import { callIcons, type CallIcon } from '../src/callIcons';
import { useEffect, useRef, useState } from 'react';
import { qualityLabel, details, encoding } from '../src/callQuality';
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
        stats: () => pc.getStats(),
        async adapt(level) {
          const sender = pc.getSenders().find(s => s.track?.kind === 'video');
          if (!sender) return;
          const params = sender.getParameters();
          if (!params.encodings?.length) return;
          Object.assign(params.encodings[0], encoding(level));
          await sender.setParameters(params);
        },
        async describe(offer, restart) {
          await pc.setLocalDescription(
            offer
              ? await pc.createOffer({ iceRestart: restart })
              : await pc.createAnswer(),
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
function control(
  icon: CallIcon,
  action: () => void,
  title: string = callIcons[icon][0],
) {
  const phone = icon === 'accept' || icon === 'hangup';
  return (
    <button
      type="button"
      className={icon}
      title={title}
      aria-label={title}
      onClick={action}
    >
      <svg
        width={phone ? 30 : 24}
        height={phone ? 30 : 24}
        viewBox="0 0 24 24"
        fill={phone ? 'currentColor' : 'none'}
        stroke={phone ? 'none' : 'currentColor'}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={callIcons[icon][1]} />
      </svg>
    </button>
  );
}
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
      {blocked &&
        control(
          'speaker',
          () => ref.current?.play().then(() => set(false)),
          'Включить звук',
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
      {view.quality && (
        <button
          className="quality"
          onClick={() => window.alert(details(view.quality!))}
        >
          {qualityLabel(view.quality, phase === 'recovering', video)}
        </button>
      )}
      <div>
        {remote && <Playback stream={remote} />}
        {video && local && !hidden && <Playback stream={local} local />}
      </div>
      <footer className={phase === 'incoming' ? 'incoming' : ''}>
        {phase === 'incoming' && control('accept', () => calls.accept())}
        {local && control(muted ? 'muted' : 'mic', () => calls.toggle('audio'))}
        {local &&
          video &&
          control(hidden ? 'hidden' : 'camera', () => calls.toggle('video'))}
        {control(
          'hangup',
          () => calls.end(),
          phase === 'incoming' ? 'Отклонить' : 'Завершить',
        )}
      </footer>
    </section>
  );
}
