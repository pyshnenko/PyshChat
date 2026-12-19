import type { Member, Message } from './types';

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
