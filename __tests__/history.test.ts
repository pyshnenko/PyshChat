import { dayLabel, clockLabel, webLinks, storageTotals } from '../src/history';
import { message } from '../src/protocol';
const id = 'a'.repeat(64);
const row = {
  text: 'Привет',
  messageId: '12345678-1234-1234-1234-123456789abc',
};
test('wire timestamps survive validation but old messages have no invented date', () => {
  const sentAt = new Date(2026, 11, 24, 9, 5).getTime();
  expect(message({ ...row, sentAt }, id, 'Антон').sentAt).toBe(sentAt);
  expect(message(row, id, 'Антон').sentAt).toBeUndefined();
  expect(() => message({ ...row, sentAt: -1 }, id, 'Антон')).toThrow();
  expect(dayLabel(sentAt)).toBe('24.12.2026');
  expect(clockLabel(sentAt)).toBe('09:05');
  expect(clockLabel()).toBe('');
  expect(dayLabel()).toBe('Дата неизвестна');
});
test('only explicit web URLs are interactive', () => {
  expect(
    webLinks(
      'file:///a javascript:test https://example.org/a, https://example.org/a http://b.ru',
    ),
  ).toEqual(['https://example.org/a', 'http://b.ru']);
});
test('space is summed from local file sizes', () => {
  const base = {
    archive: 'a',
    title: 'A',
    direct: false,
    count: 10,
    pending: false,
  };
  expect(
    storageTotals([
      { ...base, media: 100, docs: 20 },
      { ...base, media: 0, docs: 5 },
    ]),
  ).toEqual({ media: 100, docs: 25, total: 125 });
});
