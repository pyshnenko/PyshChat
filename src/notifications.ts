import { isVoice, mediaKind } from './chat';
import type { Message } from './protocol';

export function notificationPreview(m: Message) {
  if (!m.version) return m.text;
  if (m.caption) return m.caption;
  if (isVoice(m.text)) return 'Голосовое сообщение';
  const kind = mediaKind(m.text);
  return kind === 'image'
    ? 'Фото'
    : kind === 'video'
    ? 'Видео'
    : 'Файл: ' + m.text;
}

// Screen lifetime is shorter than the lifetime of the foreground service.
let reading: string | undefined;
export function readingChat(session: string, visible: boolean) {
  if (visible) reading = session;
  else if (reading === session) reading = undefined;
}

export function shouldAlert(channel: string, active: boolean) {
  return !active || reading !== channel;
}
