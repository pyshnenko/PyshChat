'use strict';
const byId = id => document.getElementById(id);
const token = location.hash.slice(1) || sessionStorage.getItem('session');
if (token) sessionStorage.setItem('session', token);
history.replaceState(null, '', '/');
const headers = { 'x-session': token };
let state = {},
  rendered = '',
  busy = false,
  timer,
  revision = 0;
function notice(message, duration = 4500) {
  clearTimeout(timer);
  byId('notice').hidden = !message;
  byId('notice').textContent = message;
  if (duration)
    timer = setTimeout(() => (byId('notice').hidden = true), duration);
}
async function request(path, body, extra = {}) {
  const response = await fetch('/' + path, {
    method: 'POST',
    headers: { ...headers, ...extra },
    body,
  });
  if (!response.ok) throw Error('Ошибка запроса');
  return response;
}
async function transfer(file, item) {
  if (busy) return;
  busy = true;
  notice(file ? 'Отправляем файл…' : 'Скачиваем файл…', 0);
  try {
    if (file) {
      if (!file.size || file.size > 2 ** 31) throw Error();
      await request('upload', file, {
        'x-name': encodeURIComponent(file.name),
      });
    } else {
      const response = await request('download', '', { 'x-key': item.key });
      const a = document.createElement('a');
      a.download = item.text.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      a.href = URL.createObjectURL(await response.blob());
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    notice(file ? 'Файл отправлен' : 'Файл проверен и скачан');
  } catch {
    notice('Не удалось передать файл. Проверьте соединение и размер файла.');
  } finally {
    busy = false;
    byId('file').value = '';
  }
}
const feed = byId('messages');
function render(data) {
  const active = !!data.active;
  byId('login').hidden = !!data.attempt;
  byId('session').hidden = !data.attempt;
  byId('chat').hidden = !active;
  byId('idle').hidden = active;
  byId('title').textContent = data.title || 'Подключение';
  byId('status').textContent =
    (data.status || '') +
    (active ? ' · ' + data.online + ' онлайн' : '') +
    (data.pending ? ' · В очереди: ' + data.pending : '');
  byId('verify').hidden = active || data.closed || !data.code;
  byId('code').textContent = data.code || '';
  const key = [data.attempt, active, data.after].join(':');
  if (key === rendered) return;
  const bottom =
    feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60 ||
    !state.active;
  rendered = key;
  feed.replaceChildren();
  if (!active) return;
  if (!data.items.length)
    feed.textContent = 'Пока нет сообщений. Напишите первым.';
  for (const m of data.items) {
    const article = document.createElement('article');
    if (m.sender === data.self) article.className = 'mine';
    const author = document.createElement('b');
    author.textContent = m.name;
    article.append(author);
    if (m.version) {
      const button = document.createElement('button');
      button.textContent =
        '↓ ' + m.text + ' · ' + Math.ceil(m.size / 1024) + ' КБ';
      button.onclick = () => transfer(null, m);
      article.append(button, m.caption || '');
    } else article.append(m.text);
    const time = document.createElement('time');
    time.textContent =
      (m.edited ? 'изменено · ' : '') +
      (m.sentAt
        ? new Date(m.sentAt).toLocaleTimeString('ru', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '');
    article.append(time);
    feed.append(article);
  }
  if (bottom) feed.scrollTop = feed.scrollHeight;
}
async function action(path, data = {}) {
  const n = ++revision;
  const next = await (await request(path, JSON.stringify(data))).json();
  if (n === revision) {
    render(next);
    state = next;
  }
}
byId('join').onsubmit = async e => {
  e.preventDefault();
  try {
    await action('join', {
      name: byId('name').value,
      address: byId('address').value,
    });
  } catch {
    notice('Проверьте имя и адрес комнаты');
  }
};
byId('leave').onclick = async () => {
  await action('leave');
  byId('text').value = '';
};
byId('compose').onsubmit = async e => {
  e.preventDefault();
  const text = byId('text').value;
  try {
    await action('send', { text });
    if (byId('text').value === text) byId('text').value = '';
    feed.scrollTop = feed.scrollHeight;
  } catch {
    notice('Сообщение не отправлено');
  }
};
byId('file').onchange = e => {
  if (e.target.files[0]) transfer(e.target.files[0]);
};
async function poll() {
  try {
    await action('state', {
      attempt: state.attempt,
      read:
        document.hasFocus() &&
        state.active &&
        feed.scrollHeight - feed.scrollTop - feed.clientHeight < 50
          ? state.after
          : 0,
    });
  } catch {
    notice('Запустите Pysh Chat Web на ноутбуке заново.');
  }
  setTimeout(poll, 900);
}
poll();
