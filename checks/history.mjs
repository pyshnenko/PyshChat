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
const queries = Array.from(
  source.matchAll(/(?:execSQL|compileStatement)\("([^"]+)"/g),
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
  const add = db.prepare(sql('INSERT OR IGNORE'));
  const read = () =>
    db
      .prepare(
        "select data,seq,hidden,rowid from chat where room='room' and k='B:1'",
      )
      .get();
  add.run('room', 'B:1', 'hello', 0, 0, null);
  const row = read().rowid;
  add.run('room', 'B:1', 'duplicate', 0, 0, null);
  assert.equal(read().data, 'hello');
  add.run('room', 'B:2', 'edit', 0, 1, 'B:1');
  db.prepare(sql('UPDATE chat SET data=')).run('edited', 'room', 'B:1');
  db.prepare(sql('UPDATE chat SET seq=')).run(17, 'room', 'B:1');
  assert.equal(read().data, 'edited');
  assert.equal(read().seq, 17);
  assert.equal(row, read().rowid);
  db.prepare(sql('UPDATE chat SET hidden=1,data=')).run(
    'removed',
    'room',
    'B:1',
  );
  add.run('room', 'B:1', 'duplicate', 0, 0, null);
  assert.equal(read().hidden, 1);
  assert.equal(read().data, 'removed');
  assert.equal(
    db
      .prepare("select count(*) as n from chat where k like 'B:%' and hidden=0")
      .get().n,
    0,
  );
  db.close();
}
console.log(
  'SQLite migration, deduplication, edits, deletion and acknowledgement OK',
);
