import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db/db.ts';
import { ChurchStore, slugify } from './churches.ts';
import { AppError } from '../errors.ts';

const store = (): ChurchStore => new ChurchStore(openDatabase(':memory:'));

describe('slugify', () => {
  it('normalises names to safe slugs', () => {
    assert.equal(slugify('Biserica Emanuel'), 'biserica-emanuel');
    assert.equal(slugify('  Betania!  '), 'betania');
    assert.equal(slugify('Smyrna Kristiansand'), 'smyrna-kristiansand');
    assert.equal(slugify('Betel Ålesund'), 'betel-alesund');
  });
});

describe('ChurchStore', () => {
  it('reports empty before the first church', () => {
    const s = store();
    assert.equal(s.isEmpty(), true);
    s.create({ name: 'Emanuel' });
    assert.equal(s.isEmpty(), false);
  });

  it('creates and reads back by id and slug', () => {
    const s = store();
    const c = s.create({ name: 'Biserica Emanuel' });
    assert.equal(c.slug, 'biserica-emanuel');
    assert.deepEqual(s.getById(c.id), c);
    assert.deepEqual(s.getBySlug('biserica-emanuel'), c);
  });

  it('rejects a duplicate slug', () => {
    const s = store();
    s.create({ name: 'Emanuel' });
    assert.throws(() => s.create({ name: 'Emanuel' }), (e) => e instanceof AppError && e.code === 'slug_taken');
  });

  it('rejects reserved and malformed slugs', () => {
    const s = store();
    assert.throws(() => s.create({ name: 'Api', slug: 'api' }), (e) => e instanceof AppError && e.code === 'slug_reserved');
    assert.throws(() => s.create({ name: 'Bad', slug: '-bad-' }), (e) => e instanceof AppError && e.statusCode === 400);
    assert.throws(() => s.create({ name: 'x' }), (e) => e instanceof AppError && e.statusCode === 400);
  });

  it('renames while keeping the slug', () => {
    const s = store();
    const c = s.create({ name: 'Emanuel' });
    const renamed = s.rename(c.id, 'Biserica Emanuel');
    assert.equal(renamed.name, 'Biserica Emanuel');
    assert.equal(renamed.slug, c.slug);
  });
});
