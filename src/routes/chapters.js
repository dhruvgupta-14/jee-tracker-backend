import { withPracticeSets } from './tasks.js';
import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import { Chapter, STAGES, STAGE_STATUS } from '../models/Chapter.js';
import { syllabusFilter } from '../data/syllabus.js';
import { DailyLog } from '../models/DailyLog.js';
import { getSettings } from '../models/Settings.js';
import { requireEditor } from '../middleware/auth.js';
import { chapterView } from '../lib/progress.js';
import { isDateStr, todayStr } from '../lib/dates.js';
import { badRequest, notFound } from '../lib/errors.js';

const router = Router();

const dateField = z.string().refine(isDateStr, 'Date must be YYYY-MM-DD');

async function loadChapter(id, session = null) {
  const ch = await Chapter.findOne({ _id: id, ...syllabusFilter() }).session(session);
  if (!ch) throw notFound('Chapter not found');
  return ch;
}

async function respond(res, ch) {
  res.locals.changeLabel ||= ch.name;
  const settings = await getSettings();
  const [view] = await withPracticeSets([ch.toObject()]);
  res.json({ chapter: chapterView(view, settings.weights, { detail: true }) });
}

// List all chapters (summary view).
router.get('/', async (req, res) => {
  const filter = syllabusFilter();
  if (req.query.classLevel) filter.classLevel = Number(req.query.classLevel);
  const [chapters, settings] = await Promise.all([
    Chapter.find(filter).sort({ classLevel: 1, subject: 1, order: 1 }).lean(),
    getSettings(),
  ]);
  await withPracticeSets(chapters);
  res.json({ chapters: chapters.map((c) => chapterView(c, settings.weights)) });
});

router.get('/:id', async (req, res) => {
  const ch = await loadChapter(req.params.id);
  await respond(res, ch);
});

const lectureCount = z.number().int().min(1).max(1000);
router.put('/:id/lecture-count', requireEditor, async (req, res) => {
  const { totalLectures, previousTotal } = z.object({
    totalLectures: lectureCount, previousTotal: lectureCount,
  }).parse(req.body);
  const ch = await loadChapter(req.params.id);
  if (ch.totalLectures !== previousTotal) throw badRequest('Lecture count changed. Refresh before editing.');
  if (totalLectures < previousTotal) {
    const removed = ch.lectures.filter(l => l.no > totalLectures);
    if (removed.some(l => l.done || l.doneAt || l.doneOn || l.note)) {
      throw badRequest('Keep all lectures with saved progress or notes.');
    }
    ch.lectures = ch.lectures.filter(l => l.no <= totalLectures);
  }
  ch.totalLectures = totalLectures;
  await ch.save();
  res.locals.changeLabel = ch.name + ' · ' + totalLectures + ' lectures';
  await respond(res, ch);
});

// Mark a lecture done/undone and/or set its note.
// Marking done also adds it to that day's log, so the daily tracker and chapter stay in sync.
const lectureSchema = z.object({
  done: z.boolean().optional(),
  note: z.string().max(2000).optional(),
  date: dateField.optional(),
  minutes: z.number().int().min(0).max(1440).nullable().optional(),
});

async function changeLecture(req, res, session) {
  const ch = await loadChapter(req.params.id, session);
  const no = Number(req.params.no);
  if (!Number.isInteger(no) || no < 1 || no > ch.totalLectures) {
    throw badRequest(`Lecture number must be between 1 and ${ch.totalLectures}`);
  }
  const body = lectureSchema.parse(req.body);
  const date = body.date || todayStr();
  if (date > todayStr()) throw badRequest("Can't log a future day");
  res.locals.changeLabel = ch.name + ' · lecture ' + no;

  let entry = ch.lectures.find((l) => l.no === no);
  if (!entry) {
    ch.lectures.push({ no });
    entry = ch.lectures[ch.lectures.length - 1];
  }

  if (body.note !== undefined) entry.note = body.note.trim();

  if (body.done === true && !entry.done) {
    entry.done = true;
    entry.doneAt = new Date();
    entry.doneOn = date;
    await DailyLog.updateOne({ date }, { $setOnInsert: { date } }, { upsert: true, session });
    await DailyLog.updateOne(
      { date, lectures: { $not: { $elemMatch: { chapter: ch._id, lectureNo: no } } } },
      { $push: { lectures: { chapter: ch._id, subject: ch.subject, lectureNo: no, minutes: body.minutes ?? null, at: new Date() } } },
      { session },
    );
  } else if (body.done === false && entry.done) {
    const prevDay = entry.doneOn;
    entry.done = false;
    entry.doneAt = null;
    entry.doneOn = null;
    if (prevDay) {
      await DailyLog.updateOne({ date: prevDay }, { $pull: { lectures: { chapter: ch._id, lectureNo: no } } }, { session });
    }
  }

  if (entry.done && body.minutes !== undefined && body.done !== true) {
    if (entry.doneOn !== date) throw badRequest('Use the original study date');
    const changed = await DailyLog.updateOne(
      { date, lectures: { $elemMatch: { chapter: ch._id, lectureNo: no } } },
      { $set: { 'lectures.$.minutes': body.minutes } }, { session });
    if (!changed.matchedCount) throw badRequest('Lecture log missing');
  }
  await ch.save({ session });
  return ch;

}

router.put('/:id/lectures/:no', requireEditor, async (req, res) => {
  // Atlas and replica sets support atomic chapter + day writes. Keep standalone development usable.
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  const ch = hello.setName || hello.msg === 'isdbgrid'
    ? await mongoose.connection.transaction(session => changeLecture(req, res, session))
    : await changeLecture(req, res, null);
  await respond(res, ch);
});

// New practice updates take precedence over older assigned sets.
const stageSchema = z.object({
  status: z.enum(STAGE_STATUS).optional(),
  doneCount: z.number().int().min(0).max(100000).optional(),
  totalCount: z.number().int().min(0).max(100000).optional(),
});

router.put('/:id/stages/:stage', requireEditor, async (req, res) => {
  const { stage } = req.params;
  if (!STAGES.includes(stage)) throw badRequest(`Stage must be one of ${STAGES.join(', ')}`);
  const body = stageSchema.parse(req.body);
  const ch = await loadChapter(req.params.id);
  if (stage === 'sheet' && body.status) ch.manualPractice = true;
  const st = ch.stages[stage];

  if (body.doneCount !== undefined) st.doneCount = body.doneCount;
  if (body.totalCount !== undefined) st.totalCount = body.totalCount;
  if (body.status) {
    st.status = body.status;
  } else if (body.doneCount !== undefined || body.totalCount !== undefined) {
    // Derive status from counts when only counts were sent.
    if (st.totalCount > 0 && st.doneCount >= st.totalCount) st.status = 'done';
    else if (st.doneCount > 0) st.status = 'doing';
    else st.status = 'todo';
  }
  st.updatedAt = new Date();
  ch.markModified(`stages.${stage}`);
  await ch.save();
  await respond(res, ch);
});

router.put('/:id/note', requireEditor, async (req, res) => {
  const { note } = z.object({ note: z.string().max(10000) }).parse(req.body);
  const ch = await loadChapter(req.params.id);
  ch.note = note;
  await ch.save();
  await respond(res, ch);
});

// Explicit setup only. Never replace dated work with an undated entry.
router.put('/:id/baseline', requireEditor, async (req, res) => {
  const ch = await loadChapter(req.params.id);
  const { numbers, stages, updatedAt } = z.object({
    numbers: z.array(z.number().int().min(1).max(ch.totalLectures)).max(ch.totalLectures),
    stages: z.partialRecord(z.enum(STAGES), z.enum(STAGE_STATUS)),
    updatedAt: z.string(),
  }).parse(req.body);
  if (ch.updatedAt.toISOString() !== updatedAt) throw badRequest('Progress changed. Refresh before editing.');
  const selected = new Set(numbers);
  for (const l of ch.lectures) {
    if (!l.doneOn && !l.doneAt) l.done = selected.has(l.no);
    selected.delete(l.no);
  }
  for (const no of selected) ch.lectures.push({ no, done: true });
  for (const [key, status] of Object.entries(stages)) {
    if (ch.stages[key].status !== status) {
      ch.stages[key].status = status;
      ch.stages[key].updatedAt = new Date();
    }
  }
  const changes = { lectures: ch.lectures, stages: ch.stages };
  if (stages.sheet) changes.manualPractice = true;
  const saved = await Chapter.findOneAndUpdate({ _id: ch._id, updatedAt: ch.updatedAt },
    { $set: changes, $inc: { __v: 1 } },
    { returnDocument: 'after', runValidators: true });
  if (!saved) throw badRequest('Progress changed. Refresh before editing.');
  await respond(res, saved);
});

export default router;
