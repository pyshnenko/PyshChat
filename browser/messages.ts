import { message, type Message } from '../src/protocol';
export type Member = {
  spki?: string;
  id: string;
  name: string;
  online: boolean;
  photo?: string;
  hasPhoto?: boolean;
  browser?: boolean;
};
export type Item = Message & {
  chat: string;
  direct?: boolean;
  votes?: Record<string, string>;
  file?: Blob;
};
export const key = (m: Message) => m.sender + ':' + m.messageId;
export const label = (m: Item) => m.caption || m.text;
export const empty = { items: [] as Item[], unread: 0 };
export type Threads = Record<string, typeof empty>;
export function project(
  current: Threads,
  batch: Item[],
  visible: string | null,
  self: string,
) {
  const next = { ...current };
  for (const m of batch) {
    const previous = next[m.chat] ?? empty;
    let { items, unread } = previous;
    if (m.target && (m.change || m.interaction)) {
      const original = items.find(x => key(x) === m.target);
      if (!original || m.interaction === 'pin') continue;
      if (m.interaction === 'reaction') {
        const votes = { ...original.votes };
        if (m.text === 'none') delete votes[m.sender];
        else votes[m.sender] = m.text;
        items = items.map(x => (x === original ? { ...x, votes } : x));
      } else if (m.change === 'delete')
        items = items.filter(x => x !== original);
      else if (original.sender === m.sender)
        items = items.map(x =>
          x === original
            ? {
                ...x,
                ...(x.version ? { caption: m.text } : { text: m.text }),
                edited: true,
              }
            : x,
        );
    } else {
      if (m.deleted || items.some(x => key(x) === key(m))) continue;
      items = [...items, m].slice(-300);
      if (m.sender !== self && visible !== m.chat) unread++;
    }
    next[m.chat] = { items, unread };
  }
  return next;
}
// The DataChannel, not the payload, identifies the sender and the dialog.
export function received(raw: unknown, peer: Member): Item {
  const m = message(raw, peer.id, peer.name);
  if (
    m.interaction === 'pin' ||
    (m.change && !m.target?.startsWith(peer.id + ':'))
  )
    throw Error();
  return { ...m, chat: peer.id, direct: true };
}
