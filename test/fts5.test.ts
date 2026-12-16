import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

describe('node:sqlite FTS5', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("create virtual table t using fts5(x, tokenize='unicode61 remove_diacritics 2')");
  db.prepare('insert into t(x) values (?)').run('Відьма прийшла до міста');

  it('matches a whole Ukrainian word', () => {
    const rows = db.prepare('select x from t where t match ?').all('міста');
    expect(rows.map((r) => ({ ...r }))).toEqual([{ x: 'Відьма прийшла до міста' }]);
  });

  it('matches a prefix term', () => {
    const rows = db.prepare('select x from t where t match ?').all('міс*');
    expect(rows.map((r) => ({ ...r }))).toEqual([{ x: 'Відьма прийшла до міста' }]);
  });
});
