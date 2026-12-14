import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sectionInView } from './section-in-view.ts';

describe('sectionInView', () => {
  const page = [
    { id: 'a', top: 100, bottom: 400 },
    { id: 'b', top: 420, bottom: 700 },
    { id: 'c', top: 720, bottom: 1500 },
  ];
  const scrolled = (by: number): { id: string; top: number; bottom: number }[] => page.map((s) => ({ id: s.id, top: s.top - by, bottom: s.bottom - by }));

  it('is the first section at the top of the page', () => {
    assert.equal(sectionInView(page, 800), 'a');
  });

  it('moves to the next section once less than half of the first is left', () => {
    assert.equal(sectionInView(scrolled(240), 800), 'a'); // 160 of 300 px left
    assert.equal(sectionInView(scrolled(260), 800), 'b'); // 140 of 300 px left
  });

  it('counts a section taller than the window once it fills half of it', () => {
    assert.equal(sectionInView(scrolled(600), 800), 'c'); // b has 100 px left, c fills 680 px
  });

  it('prefers the earlier of two sections side by side', () => {
    const columns = [
      { id: 'left', top: 0, bottom: 300 },
      { id: 'right', top: 0, bottom: 500 },
    ];
    assert.equal(sectionInView(columns, 800), 'left');
  });

  it('falls back to the section showing the most', () => {
    const slivers = [
      { id: 'a', top: -900, bottom: 40 },
      { id: 'b', top: 60, bottom: 1500 },
    ];
    assert.equal(sectionInView(slivers, 300), 'b');
    const neither = [
      { id: 'a', top: -900, bottom: 100 },
      { id: 'b', top: 250, bottom: 1500 },
    ];
    assert.equal(sectionInView(neither, 300), 'a'); // 100 px of a, 50 px of b, neither half the window
  });

  it('is null when nothing is on screen or there is nothing to measure', () => {
    assert.equal(sectionInView([{ id: 'a', top: 900, bottom: 1200 }], 800), null);
    assert.equal(sectionInView([{ id: 'a', top: -500, bottom: -10 }], 800), null);
    assert.equal(sectionInView([], 800), null);
    assert.equal(sectionInView([{ id: 'a', top: 10, bottom: 10 }], 800), null);
  });
});
