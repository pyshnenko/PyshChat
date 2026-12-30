import { matches } from '../src/search';
test('literal Cyrillic search includes captions, file names and punctuation', () => {
  const video = {
    text: 'Пример.MP4',
    size: 45,
    caption: 'Отчёт 100%_ https://example.org',
  };
  expect(matches(video, 'media', ' ПРИМЕР ')).toBe(true);
  expect(matches(video, 'links', 'отчёт 100%_')).toBe(true);
  expect(matches(video, 'docs', '')).toBe(false);
  expect(matches(video, 'all', '%_x')).toBe(false);
});
test('plain text is never a file, links can appear in either', () => {
  expect(matches({ text: 'a.jpg' }, 'media', '')).toBe(false);
  expect(matches({ text: 'a.pdf', size: 123 }, 'docs', 'pdf')).toBe(true);
  expect(matches({ text: 'https://example.org' }, 'links', '')).toBe(true);
  expect(matches({ text: 'abc' }, 'links', '')).toBe(false);
});
