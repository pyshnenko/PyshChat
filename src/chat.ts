import type { Member, Message } from './types';

export function isVoice(name: string) {
  return /^Voice-\d+\.m4a$/.test(name);
}
export function label(m: Pick<Message, 'text' | 'caption' | 'size'>) {
  if (m.caption) return m.caption;
  if (!m.size) return m.text;
  if (isVoice(m.text)) return 'Голосовое сообщение';
  const kind = mediaKind(m.text);
  return kind === 'video' ? 'Видео' : kind === 'image' ? 'Фото' : m.text;
}

export function delivery(seq: number, deviceId: string, members: Member[]) {
  if (!seq) return 'В очереди';
  const others = members.filter(m => m.id !== deviceId);
  if (others.some(m => m.read >= seq)) return 'Прочитано';
  if (others.some(m => m.received >= seq)) return 'Получено';
  return 'Отправлено';
}

export function mediaType(m: Pick<Message, 'ready' | 'uri' | 'text'>) {
  if (!m.ready || !m.uri?.startsWith('file:///')) return;
  return mediaKind(m.text);
}
export function mediaKind(name: string) {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (!name.includes('.')) return;
  if (
    [
      'jpg',
      'jpeg',
      'png',
      'webp',
      'gif',
      'bmp',
      'heic',
      'heif',
      'avif',
    ].includes(ext)
  )
    return 'image';
  if (['mp4', 'mov', 'mkv', 'm4v', 'webm', '3gp', 'avi'].includes(ext))
    return 'video';
}
