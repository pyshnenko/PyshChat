import {
  notificationPreview,
  readingChat,
  shouldAlert,
} from '../src/notifications';

test('only suppress events for the focused foreground conversation', () => {
  readingChat('group', true);
  expect(shouldAlert('group', true)).toBe(false);
  expect(shouldAlert('dm', true)).toBe(true);
  expect(shouldAlert('group', false)).toBe(true);
  readingChat('dm', true);
  readingChat('group', false);
  expect(shouldAlert('dm', true)).toBe(false);
  readingChat('dm', false);
  expect(shouldAlert('dm', true)).toBe(true);
});

test('notification preview distinguishes files from text, prefers captions', () => {
  const message = {
    messageId: '1',
    sender: 'a',
    name: 'Аня',
    text: 'trip.mp4',
  };
  const file = { ...message, version: 'v1' };
  expect(notificationPreview(message)).toBe('trip.mp4');
  expect(notificationPreview(file)).toBe('Видео');
  expect(notificationPreview({ ...file, text: 'a.jpg' })).toBe('Фото');
  expect(notificationPreview({ ...file, text: 'doc.pdf' })).toBe(
    'Файл: doc.pdf',
  );
  expect(notificationPreview({ ...file, caption: 'Поездка' })).toBe('Поездка');
});
