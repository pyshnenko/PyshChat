import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const source = readFileSync(
  new URL(
    '../android/app/src/main/java/com/pyshchat/History.kt',
    import.meta.url,
  ),
  'utf8',
);
const archiveSource = readFileSync(
  new URL(
    '../android/app/src/main/java/com/pyshchat/Archive.kt',
    import.meta.url,
  ),
  'utf8',
);
const queries = Array.from(
  (source + archiveSource).matchAll(/(?:execSQL|compileStatement)\("([^"]+)"/g),
  m => m[1],
);
const sql = prefix => queries.find(q => q.startsWith(prefix));
for (const upgrade of [false, true]) {
  const db = new DatabaseSync(':memory:');
  if (upgrade) {
    db.exec(
      'CREATE TABLE chat(room TEXT, k TEXT, data TEXT, seq INTEGER, UNIQUE(room,k))',
    );
    db.exec("INSERT INTO chat VALUES('room','old','before',1)");
    for (const q of queries.filter(q => q.startsWith('ALTER TABLE')))
      db.exec(q);
    assert.equal(
      db.prepare("SELECT hidden FROM chat WHERE k='old'").get().hidden,
      0,
    );
  } else db.exec(sql('CREATE TABLE'));
  db.exec(sql('CREATE TABLE session_state'));
  const checkpoint = db.prepare(sql('INSERT OR REPLACE INTO session_state'));
  checkpoint.run('first');
  checkpoint.run('latest');
  assert.equal(
    db.prepare('SELECT data FROM session_state WHERE id=1').get().data,
    'latest',
  );
  const add = db.prepare(sql('INSERT OR IGNORE INTO chat'));
  const read = () =>
    db
      .prepare(
        "select data,seq,hidden,rowid from chat where room='room' and k='B:1'",
      )
      .get();
  add.run('room', 'B:1', 'hello', 0, 0, null);
  db.exec(sql('CREATE TABLE calls'));
  const log = db.prepare(sql('INSERT OR REPLACE INTO calls'));
  log.run('dm', 'call1', 'incoming');
  log.run('dm', 'call1', 'finished');
  log.run('other', 'call1', 'missed');
  assert.deepEqual(
    db
      .prepare("SELECT data FROM calls WHERE room='dm'")
      .all()
      .map(row => row.data),
    ['finished'],
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM chat WHERE room='dm'").get().n,
    0,
  );
  db.exec(sql('CREATE TABLE extras'));
  const initExtras = db.prepare(sql('INSERT OR IGNORE INTO extras'));
  for (const room of ['room', 'dm']) {
    initExtras.run(room);
    db.prepare(sql('UPDATE extras SET draft=')).run(room + '-draft', room);
  }
  db.prepare(sql('UPDATE extras SET pinned=?')).run('B:1', 'room');
  const pin = db.prepare(
    source
      .match(/"SELECT c.rowid,c.k,c.data FROM extras[^"]+"/)[0]
      .slice(1, -1),
  );
  assert.equal(pin.get('room').k, 'B:1');
  assert.equal(pin.get('dm'), undefined);
  assert.equal(
    db.prepare('SELECT draft FROM extras WHERE room=?').get('room').draft,
    'room-draft',
  );
  const row = read().rowid;
  const quote = db.prepare(
    source.match(/"(SELECT rowid,data FROM chat WHERE room=[^"]+)"/)[1],
  );
  assert.equal(quote.get('room', 'B:1').rowid, row);
  assert.equal(quote.get('dm', 'B:1'), undefined);
  add.run('room', 'B:1', 'duplicate', 0, 0, null);
  assert.equal(read().data, 'hello');
  add.run('room', 'B:2', 'edit', 0, 1, 'B:1');
  db.prepare(sql('UPDATE chat SET data=? WHERE')).run('edited', 'room', 'B:1');
  db.prepare(sql('UPDATE chat SET seq=?')).run(17, 'room', 'B:1');
  assert.equal(read().data, 'edited');
  assert.equal(quote.get('room', 'B:1').data, 'edited');
  assert.equal(read().seq, 17);
  assert.equal(row, read().rowid);
  db.prepare(sql('UPDATE chat SET hidden=1,data=')).run(
    'removed',
    'room',
    'B:1',
  );
  add.run('room', 'B:1', 'duplicate', 0, 0, null);
  assert.equal(read().hidden, 1);
  assert.equal(pin.get('room'), undefined);
  assert.equal(quote.get('room', 'B:1'), undefined);
  assert.equal(read().data, 'removed');
  assert.equal(
    db
      .prepare("select count(*) as n from chat where k like 'B:%' and hidden=0")
      .get().n,
    0,
  );
  for (let i = 0; i < 100; i++) {
    add.run('offline', 'key' + i, 'queued', 0, 0, null);
    add.run('offline', 'key' + i, 'duplicate', 0, 0, null);
  }
  const queue = db.prepare(
    "SELECT k,data FROM chat WHERE room='offline' AND seq=0 ORDER BY rowid LIMIT 100",
  );
  assert.equal(queue.all().length, 100);
  for (const [i, row] of queue.all().entries()) {
    assert.equal(row.data, 'queued');
    db.prepare(sql('UPDATE chat SET seq=?')).run(i + 1, 'offline', row.k);
  }
  assert.equal(queue.all().length, 0);
  db.exec(sql('CREATE TABLE reads'));
  const init = db.prepare(sql('INSERT OR IGNORE INTO reads'));
  const advance = db.prepare(sql('UPDATE reads'));
  const query = source.match(/"SELECT count\(\*\),min[^"]+"/)[0].slice(1, -1);
  for (const column of ['rowid', 'seq']) {
    const channel = 'chat-' + column;
    const count = () =>
      db
        .prepare(query.replaceAll('$column', column))
        .get(channel, channel, 'mine:%')['count(*)'];
    const insert = (key, n, hidden = 0) =>
      Number(add.run(channel, key, 'text', n, hidden, null).lastInsertRowid);
    const old = insert('peer:0', 10);
    init.run(channel, column === 'rowid' ? old : 10);
    const first = insert('peer:1', 11);
    insert('peer:1', 11);
    insert('peer:2', 12, 1);
    insert('peer:3', 13);
    insert('mine:4', 14);
    assert.equal(count(), 2);
    advance.run(column === 'rowid' ? first : 11, channel);
    advance.run(1, channel);
    init.run(channel, 99999);
    assert.equal(count(), 1);
    db.prepare(sql('UPDATE chat SET hidden=1 WHERE')).run(channel, 'peer:3');
    assert.equal(count(), 0);
  }
  for (const name of [
    'CREATE TABLE titles',
    'CREATE TABLE archive',
    'CREATE INDEX archive_kind',
    'CREATE INDEX chat_timeline',
  ])
    db.exec(sql(name));
  const index = db.prepare(sql('INSERT OR REPLACE INTO archive'));
  // Use the production keyset query with the three filter branches.
  const statements = [
    ...archiveSource.matchAll(/val sql=([\s\S]*?)\n        db.rawQuery/g),
  ].map(match => match[1].replace(/"\s*\+\s*"/g, '').replaceAll('"', ''));
  const page = (kind = '', needle = '', before = Number.MAX_SAFE_INTEGER) =>
    db
      .prepare(
        statements[0]
          .replace('+scope+', 'c.room=? AND ')
          .replace('+filter+', kind),
      )
      .all('a', String(before), needle);
  const attach = (room, i, seq = i, hidden = 0) => {
    const key = 'b:' + i;
    add.run(room, key, 'row' + i, seq, hidden, null);
    index.run(
      room,
      key,
      i === 5 ? 'привет 100%' : 'msg',
      i === 8 ? 'media' : 'docs',
      Number(i === 7),
      'file' + i,
    );
  };
  for (let i = 1; i <= 126; i++) attach('a', i);
  attach('b', 127);
  attach('a', 128, 128, 1);
  const globalPage = db.prepare(
    statements[0].replace('+scope+', '').replace('+filter+', ''),
  );
  const globalRows = globalPage.all('99999', '');
  assert.equal(globalRows[0].room, 'b');
  assert.equal(globalRows[1].room, 'a');
  assert.equal(globalRows.length, 51);
  assert.equal(globalPage.all('99999', 'привет 100%').length, 1);
  assert.equal(globalPage.all('99999', '%_').length, 0);
  assert.equal(
    globalPage.all(String(globalRows[49].rowid), '')[0].rowid,
    globalRows[50].rowid,
  );
  const first = page().slice(0, 50);
  attach('a', 129, 0);
  const second = page('', '', first.at(-1).rowid).slice(0, 50);
  const third = page('', '', second.at(-1).rowid);
  assert.equal(
    new Set([...first, ...second, ...third].map(r => r.rowid)).size,
    126,
  );
  assert.equal(page('', 'ПРИВЕТ 100%'.toLowerCase()).length, 1);
  assert.equal(page(" AND a.kind='media'")[0].data, 'row8');
  assert.equal(page(' AND a.links=1')[0].data, 'row7');
  const clean = db.prepare(statements[2]);
  assert.equal(clean.all('a', 'a', 'b:129', 'b:129').length, 0);
  assert.deepEqual(
    clean.all('a', 'a', 'b:8', 'b:8').map(r => r.path),
    ['file8'],
  );
  assert.equal(clean.all('', '', '', '').length, 128);
  const marker = db.prepare(sql('UPDATE chat SET data=?,hidden=1,target=NULL'));
  marker.run('marker', 'a', 'b:5');
  assert.equal(page('', 'привет').length, 0);
  assert.equal(page('', '', first.at(-1).rowid)[0].rowid, second[0].rowid);
  add.run('legacy', 'A:1', 'initial host', 1, 0, null);
  add.run('candidate', 'A:1', 'synced copy', 93, 0, null);
  add.run('legacy', 'A:2', 'last event', 1, 0, null);
  db.prepare(sql('UPDATE chat SET seq=rowid')).run('legacy');
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS n FROM chat WHERE room='legacy' AND seq<>rowid",
      )
      .get().n,
    0,
  );
  assert.equal(
    db.prepare("SELECT max(seq) AS n FROM chat WHERE room='candidate'").get().n,
    93,
  );
  db.close();
}
console.log(
  'SQLite migration, deduplication, edits, deletion and acknowledgement OK',
);
