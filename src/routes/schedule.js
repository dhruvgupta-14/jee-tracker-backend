import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import course from '../data/class11-schedule.json' with { type: 'json' };
import { Chapter } from '../models/Chapter.js';
import { SUBJECTS, syllabusFilter } from '../data/syllabus.js';
import { addDays, todayStr, isDateStr, weekday } from '../lib/dates.js';
import { badRequest } from '../lib/errors.js';
import { getSettings } from '../models/Settings.js';

const Plan = mongoose.model('Plan', new mongoose.Schema({
  key: { type: String, unique: true }, moves: { type: Map, of: String }, version: Number,
}));
const router = Router();
const { liveCourse } = course;
const slots = [
  { date: liveCourse.lessons[0].date, chapterKey: liveCourse.chapterKey, lecture: 1, live: true },
  ...course.days.flatMap(d => SUBJECTS.filter(s => d[s]).map(s => ({ date: d.date, ...d[s] }))),
];

export function scheduleRows(chapters, moves = {}) {
  const byKey = new Map(chapters.map(c => [c.key, c]));
  return slots.flatMap(slot => {
    const c = byKey.get(slot.chapterKey);
    if (!c) return [];
    const no = slot.lecture;
    const id = c.key + '-' + no;
    const logged = c.lectures.find(l => l.no === no && l.done);
    const live = slot.live ? liveCourse.lessons[no - 1] : null;
    return [{ id, chapterId: String(c._id), name: c.name, subject: c.subject, branch: c.branch, no,
      original: slot.date, date: moves[id] ?? slot.date, live,
      done: Boolean(logged), doneOn: logged?.doneOn || null }];
  });
}

async function current() {
  const [plan, chapters, settings] = await Promise.all([
    Plan.findOne({ key: 'main' }).lean(),
    Chapter.find(syllabusFilter()).select('key name subject branch lectures.no lectures.done lectures.doneOn').lean(),
    getSettings(),
  ]);
  return { version: plan?.version || 0, rows: scheduleRows(chapters, plan?.moves), restDay: settings.restDay };
}

export function changesFor({ rows, restDay }, { id, date, mode }, today = todayStr()) {
  const item = rows.find(r => r.id === id);
  if (!item || item.done) throw badRequest('Choose an unfinished lecture');
  if (item.live && item.original >= today) throw badRequest('Upcoming live dates are fixed');
  if (mode === 'skip') return [{ id, date: '' }];
  if (!isDateStr(date) || date < today || date > addDays(today, 730)) throw badRequest('Choose a date in the next two years');
  const same = rows.filter(r => r.id !== id && r.subject === item.subject);
  const occupied = new Map(same.filter(r => r.date).map(r => [r.date, r]));
  const locked = r => r && (r.done || r.live);
  if (mode === 'swap') {
    const target = occupied.get(date);
    if (!target || locked(target) || !item.date || item.date < today || item.live) throw badRequest('Swap two unfinished recordings');
    return [{ id, date }, { id: target.id, date: item.date }];
  }
  const changes = [];
  let next = item;
  let day = date;
  while (next) {
    if (day > addDays(today, 730)) throw badRequest('No open date');
    if (!locked(occupied.get(day)) && weekday(day) !== restDay) {
      changes.push({ id: next.id, date: day });
      next = occupied.get(day);
    }
    day = addDays(day, 1);
  }
  return changes;
}

router.get('/', async (req, res) => res.json(await current()));
router.put('/', async (req, res) => {
  const input = z.object({ id: z.string(), date: z.string(), mode: z.enum(['move','swap','skip']),
    version: z.number().int(), preview: z.boolean() }).parse(req.body);
  const plan = await current();
  if (plan.version !== input.version) throw badRequest('Schedule changed. Refresh and preview again.');
  const changes = changesFor(plan, input);
  res.locals.preview = input.preview;
  if (input.preview) return res.json({ changes });
  const updates = Object.fromEntries(changes.map(c => ['moves.' + c.id, c.date]));
  try {
    const result = await Plan.updateOne({ key: 'main', version: plan.version },
      { $set: updates, $inc: { version: 1 } }, { upsert: plan.version === 0 });
    if (!result.matchedCount && !result.upsertedCount) throw badRequest('Schedule changed. Refresh and try again.');
  } catch (err) {
    if (err.code === 11000) throw badRequest('Schedule changed. Refresh and try again.');
    throw err;
  }
  res.locals.changeLabel = 'Schedule · ' + changes.length + ' changes';
  res.json({ changes });
});
export default router;
