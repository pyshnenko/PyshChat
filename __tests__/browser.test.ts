import { project, received, key, type Item } from '../browser/messages';
const other = {
  id: 'a'.repeat(64),
  browser: true,
  name: 'Laptop',
  online: true,
};
const me = 'b'.repeat(64);
const msg: Item = {
  messageId: '12345678-0000-0000-0000-000000000001',
  sender: other.id,
  name: other.name,
  text: 'Текст',
  chat: other.id,
};
test('direct packets cannot impersonate the sender or change the recipient', () => {
  expect(
    received({ ...msg, sender: me, chat: '', name: 'fake' }, other),
  ).toMatchObject({ ...msg, direct: true });
  expect(() =>
    received(
      { ...msg, change: 'delete', target: me + ':' + msg.messageId },
      other,
    ),
  ).toThrow();
  expect(() =>
    received(
      {
        ...msg,
        interaction: 'pin',
        text: 'on',
        target: me + ':' + msg.messageId,
      },
      other,
    ),
  ).toThrow();
});
test('messages, reactions and edits stay inside the addressed thread', () => {
  const batch = [msg, msg, { ...msg, chat: '' }];
  const initial = project({}, batch, '', me);
  expect(initial[other.id].unread).toBe(1);
  expect(initial[''].unread).toBe(0);
  const target = key(msg);
  const edited = project(
    initial,
    [
      { ...msg, target, change: 'edit', text: 'Правка' },
      { ...msg, target, interaction: 'reaction', text: '👍' },
    ],
    null,
    me,
  );
  expect(edited[other.id].items[0]).toMatchObject({
    text: 'Правка',
    votes: { [other.id]: '👍' },
  });
  expect(edited[''].items[0].text).toBe('Текст');
  const deleted = project(
    edited,
    [{ ...msg, target, change: 'delete' }],
    null,
    me,
  );
  expect(deleted[other.id].items).toHaveLength(0);
  expect(deleted[''].items).toHaveLength(1);
});
