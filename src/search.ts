import { mediaKind } from './chat';
import { webLinks } from './history';
export const filters = {
  all: 'Все',
  media: 'Фото и видео',
  docs: 'Документы',
  links: 'Ссылки',
};
export type Filter = keyof typeof filters;
export function matches(
  item: { text: string; caption?: string; size?: number },
  kind: Filter,
  query: string,
) {
  const body = item.text + '\n' + (item.caption ?? '');
  if (!body.toLowerCase().includes(query.trim().toLowerCase())) return false;
  if (kind === 'links') return webLinks(body).length > 0;
  if (kind === 'all') return true;
  return !!item.size && !!mediaKind(item.text) === (kind === 'media');
}
