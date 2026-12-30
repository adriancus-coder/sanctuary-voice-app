import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { programWhen, upcomingPrograms, type Program } from './program.ts';

const OSLO = 'Europe/Oslo';
const at = (iso: string): number => Date.parse(iso);
const program = (name: string, date: string, time: string | null, startsAt: string): Program => ({ name, date, time, startsAt: at(startsAt), timeZone: OSLO });
const sunday = program('Serviciu', '2027-01-03', '10:00', '2027-01-03T10:00:00+01:00');

describe('NEXT-PROGRAM: the next program', () => {
  it('is the soonest one still ahead, and stays for an hour after it began', () => {
    const wednesday = program('Rugăciune', '2027-01-06', '18:00', '2027-01-06T18:00:00+01:00');
    const names = (now: string): string[] => upcomingPrograms([wednesday, sunday], at(now)).map((p) => p.name);
    assert.deepEqual(names('2027-01-01T12:00:00+01:00'), ['Serviciu', 'Rugăciune']);
    assert.deepEqual(names('2027-01-03T10:59:00+01:00'), ['Serviciu', 'Rugăciune']);
    assert.deepEqual(names('2027-01-03T11:00:00+01:00'), ['Rugăciune']);
  });

  it('without a time stays for its whole day, in the church’s time zone', () => {
    const day = program('Tabără', '2027-01-03', null, '2027-01-03T00:00:00+01:00');
    assert.equal(upcomingPrograms([day], at('2027-01-03T23:30:00+01:00')).length, 1);
    assert.equal(upcomingPrograms([day], at('2027-01-04T00:30:00+01:00')).length, 0);
  });

  it('is said in the listener’s language: today, tomorrow, or the day alone', () => {
    const ro = programWhen(sunday, 'ro', at('2027-01-02T23:30:00+01:00'));
    assert.deepEqual([ro.near, ro.day], ['mâine', 'duminică, 3 ianuarie']);
    assert.equal(programWhen(sunday, 'en', at('2027-01-03T00:30:00+01:00')).near, 'today');
    assert.deepEqual(programWhen(sunday, 'nb', at('2026-12-30T12:00:00+01:00')), { days: 4, near: null, day: 'søndag 3. januar' });
    // The church's calendar and digits, not another year count.
    assert.match(programWhen(sunday, 'fa', at('2026-12-30T12:00:00+01:00')).day, /3/);
  });
});
