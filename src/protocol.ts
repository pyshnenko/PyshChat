export type Packet = Record<string, unknown>;
export function check(value: unknown): asserts value {
  if (!value) throw new Error('Некорректные данные или нет доступа');
}
export function record(value: unknown): Packet {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Packet;
}
export function string(value: unknown, max: number) {
  check(
    typeof value === 'string' && value.trim().length > 0 && value.length <= max,
  );
  return value;
}
export function id(value: unknown) {
  const result = string(value, 36);
  check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(result));
  return result;
}
export function fingerprint(value: unknown) {
  const result = string(value, 64);
  check(/^[0-9a-f]{64}$/.test(result));
  return result;
}
export function integer(
  value: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
) {
  check(
    typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= min &&
      value <= max,
  );
  return value;
}
export function messageKey(raw: unknown) {
  const key = string(raw, 101);
  const [owner, mid] = key.split(':');
  check(key === fingerprint(owner) + ':' + id(mid));
  return key;
}
export const reactions = ['👍', '❤️', '😂', '🔥', '😮', '😢'] as const;
export type Message = {
  interaction?: 'reaction' | 'pin';
  sentAt?: number;
  change?: 'edit' | 'delete';
  target?: string;
  deleted?: boolean;
  edited?: boolean;
  replyTo?: string;
  forwardedFrom?: string;
  caption?: string;
  messageId: string;
  name: string;
  sender: string;
  text: string;
  version?: string;
  size?: number;
};
export function message(raw: unknown, sender: string, name: string): Message {
  const m = record(raw);
  const base = {
    ...(m.sentAt === undefined
      ? {}
      : { sentAt: integer(m.sentAt, 1, 8640000000000000) }),
    messageId: id(m.messageId),
    sender: fingerprint(sender),
    name: string(name, 40),
    text: string(m.text, m.version === undefined ? 3000 : 200),
  };
  // Older clients see a hidden marker, not a chat message or an unknown edit.
  if (m.interaction !== undefined) {
    const target = messageKey(m.target);
    check(
      target !== sender + ':' + base.messageId &&
        m.version === undefined &&
        m.size === undefined &&
        m.change === undefined,
    );
    const interaction = m.interaction;
    check(interaction === 'reaction' || interaction === 'pin');
    check(
      interaction === 'pin'
        ? ['on', 'off'].includes(base.text)
        : ['none', ...reactions].includes(base.text),
    );
    return { ...base, interaction, target, deleted: true };
  }
  if (m.change !== undefined) {
    check(
      m.version === undefined &&
        m.size === undefined &&
        (m.change === 'edit' || m.change === 'delete'),
    );
    const target = messageKey(m.target);
    check(target !== sender + ':' + base.messageId);
    if (m.change === 'edit') check(target.startsWith(sender + ':'));
    return {
      ...base,
      change: m.change,
      target,
      text: m.change === 'delete' ? 'Сообщение удалено' : base.text,
    };
  }
  if (m.deleted === true) {
    check(m.version === undefined && m.size === undefined);
    return { ...base, deleted: true, text: 'Сообщение удалено' };
  }
  const meta = {
    ...(m.edited === true ? { edited: true } : {}),
    ...(m.replyTo !== undefined ? { replyTo: messageKey(m.replyTo) } : {}),
    ...(m.forwardedFrom !== undefined
      ? { forwardedFrom: string(m.forwardedFrom, 40) }
      : {}),
  };
  if (m.version === undefined) {
    check(m.size === undefined);
    return { ...base, ...meta };
  }
  return {
    ...base,
    ...meta,
    ...(m.caption !== undefined ? { caption: string(m.caption, 3000) } : {}),
    version: fingerprint(m.version),
    size: integer(m.size, 1, 2 ** 31),
  };
}
export function invitation(raw: unknown) {
  const p = record(raw);
  check(p.v === 1);
  const host = string(p.host, 15);
  check(
    host.split('.').length === 4 &&
      host.split('.').every(x => /^\d{1,3}$/.test(x) && Number(x) <= 255),
  );
  return {
    host,
    port: integer(p.port, 1, 65535),
    roomId: id(p.roomId),
    ownerId: fingerprint(p.ownerId),
  };
}
