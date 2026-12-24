import type { ArchiveChat } from './types';

export function dayLabel(time?: number) {
  if (!time) return 'Дата неизвестна';
  const d = new Date(time);
  return [
    String(d.getDate()).padStart(2, '0'),
    String(d.getMonth() + 1).padStart(2, '0'),
    d.getFullYear(),
  ].join('.');
}

export function clockLabel(time?: number) {
  if (!time) return '';
  const d = new Date(time);
  return [d.getHours(), d.getMinutes()]
    .map(n => String(n).padStart(2, '0'))
    .join(':');
}

export function webLinks(text: string) {
  return [
    ...new Set(
      (text.match(/https?:\/\/[^\s<>]+/gi) ?? []).map(url =>
        url.replace(/[.,!?;:]+$/, ''),
      ),
    ),
  ];
}

export function storageTotals(chats: ArchiveChat[]) {
  const media = chats.reduce((sum, c) => sum + c.media, 0);
  const docs = chats.reduce((sum, c) => sum + c.docs, 0);
  return { media, docs, total: media + docs };
}
