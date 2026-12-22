import { Router } from 'express';
import { z } from 'zod';
import { Chapter, STAGES, STAGE_STATUS } from '../models/Chapter.js';
import { syllabusFilter } from '../data/syllabus.js';
import { DailyLog } from '../models/DailyLog.js';
import { getSettings } from '../models/Settings.js';
import { requireStudent } from '../middleware/auth.js';
import { chapterView } from '../lib/progress.js';
import { isDateStr, todayStr } from '../lib/dates.js';
import { badRequest, notFound } from '../lib/errors.js';

const router = Router();

const dateField = z.string().refine(isDateStr, 'Date must be YYYY-MM-DD');

async function loadChapter(id) {
  const ch = await Chapter.findOne({ _id: id, ...syllabusFilter() });
  if (!ch) throw notFound('Chapter not found');
  return ch;
}

async function respond(res, ch) {
  const settings = await getSettings();
  res.json({ chapter: chapterView(ch.toObject(), settings.weights, { detail: true }) });
}

// List all chapters (summary view).
router.get('/', async (req, res) => {
  const filter = syllabusFilter();
  if (req.query.classLevel) filter.classLevel = Number(req.query.classLevel);
  const [chapters, settings] = await Promise.all([
    Chapter.find(filter).sort({ classLevel: 1, subject: 1, order: 1 }).lean(),
    getSettings(),
  ]);
  res.json({ chapters: chapters.map((c) => chapterView(c, settings.weights)) });
});

router.get('/:id', async (req, res) => {
  const ch = await loadChapter(req.params.id);
  await respond(res, ch);
});

// Mark a lecture done/undone and/or set its note.
// Marking done also adds it to that day's log, so the daily tracker and chapter stay in sync.
const lectureSchema = z.object({
  done: z.boolean().optional(),
  note: z.string().max(2000).optional(),
  date: dateField.optional(),
});

router.put('/:id/lectures/:no', requireStudent, async (req, res) => {
  const ch = await loadChapter(req.params.id);
  const no = Number(req.params.no);
  if (!Number.isInteger(no) || no < 1 || no > ch.totalLectures) {
    throw badRequest(`Lecture number must be between 1 and ${ch.totalLectures}`);
  }
  const body = lectureSchema.parse(req.body);
  const date = body.date || todayStr();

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
    await DailyLog.updateOne({ date }, { $setOnInsert: { date } }, { upsert: true });
    await DailyLog.updateOne(
      { date, lectures: { $not: { $elemMatch: { chapter: ch._id, lectureNo: no } } } },
      { $push: { lectures: { chapter: ch._id, subject: ch.subject, lectureNo: no, at: new Date() } } },
    );
  } else if (body.done === false && entry.done) {
    const prevDay = entry.doneOn;
    entry.done = false;
    entry.doneAt = null;
    entry.doneOn = null;
    if (prevDay) {
      await DailyLog.updateOne({ date: prevDay }, { $pull: { lectures: { chapter: ch._id, lectureNo: no } } });
    }
  }

  await ch.save();
  await respond(res, ch);
});

// Update a stage: class notes / sheet / pyq / short notes.
const stageSchema = z.object({
  status: z.enum(STAGE_STATUS).optional(),
  doneCount: z.number().int().min(0).max(100000).optional(),
  totalCount: z.number().int().min(0).max(100000).optional(),
});

router.put('/:id/stages/:stage', requireStudent, async (req, res) => {
  const { stage } = req.params;
  if (!STAGES.includes(stage)) throw badRequest(`Stage must be one of ${STAGES.join(', ')}`);
  const body = stageSchema.parse(req.body);
  const ch = await loadChapter(req.params.id);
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

router.put('/:id/note', requireStudent, async (req, res) => {
  const { note } = z.object({ note: z.string().max(10000) }).parse(req.body);
  const ch = await loadChapter(req.params.id);
  ch.note = note;
  await ch.save();
  await respond(res, ch);
});

export default router;
