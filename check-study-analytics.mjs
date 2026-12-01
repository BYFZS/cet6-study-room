import {mergePendingPracticeActivity, PRACTICE_ACTIVITY_PREFIX} from './dist/study-activity.mjs';
import assert from 'node:assert/strict';
import {calendarDays, formatStudyTime, shiftMonth, STUDY_MODULES, summarizeStudy} from './dist/study-analytics.mjs';
import {studyHeatColors} from './dist/study-stats-ui.mjs';

const time = (day, clock) => Date.parse(`2026-11-${day}T${clock}+08:00`);
const log = (word, day, clock, options = {}) => ({
  word, at: time(day, clock), correct: true, ...options
});
const timed = activeMs => ({reliable: true, activeMs});
const logs = [
  log('avoid', 18, '08:00:30', {correct: false, timing: timed(30000)}),
  log('avoid', 17, '23:40:00', {correct: false}),
  log('likely', 18, '08:00:40', {timing: timed(20000)}),
  log('likely', 18, '08:02:00', {correct: false, assist: true}),
  log('assume', 18, '00:00:05', {timing: timed(10000)}),
  log('benefit', 18, '09:00:00', {timing: timed(500000)}),
  log('concern', 18, '09:01:00', {timing: {reliable: false, activeMs: 5000}}),
  log('avoid', 18, '10:00:00', {correct: false}),
  log('maintain', 19, '09:00:00')
];
const {daily, repeated} = summarizeStudy(logs, time(18, '20:00:00'));
const expectedHours = entries => Object.assign(Array(24).fill(0), entries);
const expectedModules = entries => ({...Object.fromEntries(Object.keys(STUDY_MODULES).map(key => [key,0])), ...entries});
assert.deepEqual(daily.get('2026-11-17'), {
  newWords: 1, reviewed: 0, practiced: 1, attempts: 1, milliseconds: 5000, moduleMs:expectedModules({vocabulary:5000}), hourlyMs: expectedHours({23:5000})
});
assert.deepEqual(daily.get('2026-11-18'), {
  newWords: 4, reviewed: 1, practiced: 5, attempts: 7, milliseconds: 225000, moduleMs:expectedModules({vocabulary:225000}), hourlyMs: expectedHours({0:5000,8:220000})
});
assert.equal(daily.has('2026-11-19'), false);
const acrossHour = summarizeStudy([
  log('avoid', 18, '13:00:25', {timing: timed(45000)}),
  log('likely', 18, '13:00:05', {timing: timed(10000)})
], time(18, '20:00:00')).daily.get('2026-11-18');
assert.equal(acrossHour.milliseconds, 45000);
assert.deepEqual(acrossHour.hourlyMs, expectedHours({12:20000,13:25000}));
assert.equal(repeated.length, 1);
assert.equal(repeated[0].word, 'avoid');
assert.equal(repeated[0].count, 3);
assert.equal(repeated[0].days.size, 2);
const spellingErrors = summarizeStudy([
  log('lack', 17, '09:00:00', {correct: false}),
  log('lack', 17, '09:01:00', {correct: false, assist: true})
]).repeated;
assert.equal(spellingErrors[0].count, 2);
assert.equal(spellingErrors[0].spelling, 1);
assert.equal(summarizeStudy([log('lack', 17, '09:00:00')]).daily.get('2026-11-17').milliseconds, 0);
assert.equal(shiftMonth('2026-01', -1), '2025-12');
assert.equal(calendarDays('2028-02').filter(Boolean).length, 29);
assert.equal(calendarDays('2026-11')[6], '2026-11-01');
assert.equal(formatStudyTime(225000), '3 分 45 秒');
const logged = summarizeStudy([
  log('avoid', 18, '08:00:30', {timing: timed(30000)}),
  log('likely', 18, '08:04:00', {timing: {...timed(180000),studyActivityTracked:true}})
], time(19, '10:00:00'), [
  {mode:'study-activity',start:time(18,'07:59:50'),at:time(18,'08:01:30')},
  {mode:'study-activity',start:time(18,'08:00:40'),at:time(18,'08:01:10')},
  {mode:'study-activity',start:time(19,'09:00:00'),at:time(19,'09:02:00')}
]).daily;
assert.equal(logged.get('2026-11-18').milliseconds,100000);
assert.deepEqual(logged.get('2026-11-18').hourlyMs,expectedHours({7:10000,8:90000}));
assert.equal(logged.get('2026-11-19').practiced,0);
assert.equal(logged.get('2026-11-19').milliseconds,120000);
const rounds = [];
const entries = new Map(['listening','reading','writing','translation','exam'].map((module, i) => {
  const start = time(19, '09:00:00') + i * 60000;
  const at = start + 60000;
  return [PRACTICE_ACTIVITY_PREFIX + [module, start, at].join(':'),
    JSON.stringify({mode: 'study-activity', module, start, at})];
}));
const storage = {
  get length() { return entries.size; },
  key: i => [...entries.keys()][i],
  getItem: key => entries.get(key),
  removeItem: key => entries.delete(key)
};
assert.equal(mergePendingPracticeActivity(rounds, () => false, storage), false);
assert.equal(entries.size, 5);
assert.equal(rounds.length, 0);
assert.equal(mergePendingPracticeActivity(rounds, () => true, storage), true);
assert.equal(entries.size, 0);
assert.equal(mergePendingPracticeActivity(rounds, () => true, storage), false);
const practiceDay = summarizeStudy([], time(19, '09:06:00'), rounds).daily.get('2026-11-19');
assert.equal(practiceDay.practiced, 0);
assert.equal(practiceDay.milliseconds, 300000);
assert.deepEqual(practiceDay.hourlyMs, expectedHours({9:300000}));
assert.deepEqual(practiceDay.moduleMs, expectedModules({listening:60000, reading:60000, writing:60000, translation:60000, exam:60000}));
const overlap = summarizeStudy([], time(19,'10:00:00'), [
  {mode:'study-activity', module:'reading', start:time(18,'23:59:00'), at:time(19,'00:02:00')},
  {mode:'study-activity', module:'listening', start:time(19,'00:00:00'), at:time(19,'00:03:00')}
]).daily;
assert.equal(overlap.get('2026-11-18').moduleMs.reading, 60000);
assert.deepEqual(overlap.get('2026-11-19').moduleMs, expectedModules({reading:120000,listening:60000}));
assert.equal(overlap.get('2026-11-19').milliseconds, 180000);

const monthColors=studyHeatColors([0,23,22,23,225,410]);
assert.equal(monthColors.size,4);
assert.equal(monthColors.has(0),false);
assert.notEqual(monthColors.get(22).fill,monthColors.get(23).fill);
const sumColor=({fill})=>fill.match(/\d+/g).map(Number).reduce((a,b)=>a+b,0);
const dense=studyHeatColors(Array.from({length:31},(_,i)=>i+1));
const values=[...dense.values()];
assert.equal(new Set(values.map(color=>color.fill)).size,31);
assert.ok(values.every((color,i)=>i===0||sumColor(color)<sumColor(values[i-1])));
assert.equal(values[0].ink,'#000');
assert.equal(values.at(-1).ink,'#fff');
console.log('PASS: continuous heat colours, practice time by module, historical counts, overlapping and cross-midnight timing, and repeated errors.');
