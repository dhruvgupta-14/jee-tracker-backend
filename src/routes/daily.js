import { Router } from 'express';
import { z } from 'zod';
import { DailyLog, PRACTICE_TYPES } from '../models/DailyLog.js';
import { Chapter } from '../models/Chapter.js';
import { getSettings } from '../models/Settings.js';
import { requireEditor } from '../middleware/auth.js';
import { isDateStr, todayStr } from '../lib/dates.js';
import { badRequest } from '../lib/errors.js';
import { SUBJECTS, syllabusFilter } from '../data/syllabus.js';

const router = Router();

function checkDate(date) {
  if (!isDateStr(date)) throw badRequest('Date must be YYYY-MM-DD');
  if (date > todayStr()) throw badRequest("Can't log a future day");
  return date;
}

export function daySummary(log) {
  const lecturesBySubject = Object.fromEntries(SUBJECTS.map((s) => [s, 0]));
  for (const l of log?.lectures || []) lecturesBySubject[l.subject] = (lecturesBySubject[l.subject] || 0) + 1;
  const practiceDone = (log?.practice || []).filter((p) => p.done).length;
  const subjectStats = Object.fromEntries(SUBJECTS.map(s => [s, { minutes: 0, attempted: 0, correct: 0 }]));
  let lectureMinutes = 0, practiceMinutes = 0, attempted = 0, correct = 0, revision = 0;
  for (const l of log.lectures || []) {
    lectureMinutes += l.minutes || 0;
    if (subjectStats[l.subject]) subjectStats[l.subject].minutes += l.minutes || 0;
  }
  for (const p of log.practice || []) {
    practiceMinutes += p.minutes || 0;
    if (p.type === 'revision') revision += p.minutes || 0;
    attempted += p.attempted || 0;
    correct += p.correct || 0;
    const stats = subjectStats[p.subject];
    if (stats) {
      stats.minutes += p.minutes || 0;
      stats.attempted += p.attempted || 0;
      stats.correct += p.correct || 0;
    }
  }
  const measured = (log.lectures || []).some(l => l.minutes != null) || practiceMinutes > 0;
  return {
    minutes: measured ? lectureMinutes + practiceMinutes : null,
    lectureMinutes, attempted, correct, revision, subjectStats,
    date: log.date,
    lectures: (log?.lectures || []).length,
    lecturesBySubject,
    practiceDone,
    practiceMinutes,
    hasNote: Boolean(log?.dayNote),
  };
}

async function fullDay(date) {
  const [log, settings] = await Promise.all([DailyLog.findOne({ date }).lean(), getSettings()]);
  const ids = [
    ...(log?.lectures || []).map((l) => l.chapter),
    ...(log?.practice || []).map((p) => p.chapter).filter(Boolean),
  ];
  const chapters = ids.length ? await Chapter.find({ _id: { $in: ids } }).select('name subject').lean() : [];
  const nameOf = new Map(chapters.map((c) => [String(c._id), c.name]));

  const slots = Math.max(settings.practiceSessions, ...(log?.practice || []).map((p) => p.slot));
  const practice = Array.from({ length: slots }, (_, i) => {
    const p = (log?.practice || []).find((x) => x.slot === i + 1);
    return {
      slot: i + 1,
      recorded: Boolean(p),
      done: Boolean(p?.done),
      subject: p?.subject || '',
      chapterId: p?.chapter ? String(p.chapter) : '',
      chapterName: p?.chapter ? nameOf.get(String(p.chapter)) || '' : '',
      type: p?.type || 'sheet',
      minutes: p?.minutes || 0,
      attempted: p?.attempted || 0,
      correct: p?.correct || 0,
      note: p?.note || '',
    };
  });

  return {
    date,
    lectures: (log?.lectures || []).map((l) => ({
      chapterId: String(l.chapter),
      chapterName: nameOf.get(String(l.chapter)) || 'Unknown chapter',
      subject: l.subject,
      lectureNo: l.lectureNo,
      at: l.at,
      minutes: l.minutes ?? null,
    })),
    practice,
    lectureMinutes: (log?.lectures || []).reduce((sum, l) => sum + (l.minutes || 0), 0),
    practiceMinutes: (log?.practice || []).reduce((sum, p) => sum + p.minutes, 0),
    dayNote: log?.dayNote || '',
    targets: { lecturesPerSubject: settings.lecturesPerSubject, practiceSessions: settings.practiceSessions },
  };
}

// Summaries for a date range (for the history calendar).
router.get('/', async (req, res) => {
  const { from, to } = req.query;
  const filter = {};
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = checkDate(String(from));
    if (to) filter.date.$lte = String(to);
  }
  const logs = await DailyLog.find(filter).sort({ date: 1 }).lean();
  res.json({ days: logs.map(daySummary) });
});

router.get('/:date', async (req, res) => {
  res.json({ day: await fullDay(checkDate(req.params.date)) });
});

const practiceSchema = z.object({
  done: z.boolean().optional(),
  subject: z.union([z.enum(SUBJECTS), z.literal('')]).optional(),
  chapterId: z.string().optional(),
  type: z.enum(PRACTICE_TYPES).optional(),
  minutes: z.number().int().min(0).max(1440).optional(),
  attempted: z.number().int().min(0).max(10000).optional(),
  correct: z.number().int().min(0).max(10000).optional(),
  note: z.string().max(2000).optional(),
});

router.put('/:date/practice/:slot', requireEditor, async (req, res) => {
  const date = checkDate(req.params.date);
  const slot = Number(req.params.slot);
  if (!Number.isInteger(slot) || slot < 1 || slot > 6) throw badRequest('Slot must be 1-6');
  const body = practiceSchema.parse(req.body);

  let chapter;
  if (body.chapterId !== undefined) {
    if (body.chapterId === '') chapter = null;
    else {
      const ch = await Chapter.findOne({ _id: body.chapterId, ...syllabusFilter() }).select('_id subject').lean();
      if (ch && body.subject && ch.subject !== body.subject) throw badRequest('Subject does not match chapter');
      if (!ch) throw badRequest('Chapter not found');
      chapter = ch._id;
    }
  }

  const log = (await DailyLog.findOne({ date })) || new DailyLog({ date });
  let p = log.practice.find((x) => x.slot === slot);
  if (!p) {
    log.practice.push({ slot });
    p = log.practice[log.practice.length - 1];
  }
  for (const k of ['done', 'subject', 'type', 'minutes', 'attempted', 'correct', 'note']) {
    if (body[k] !== undefined) p[k] = body[k];
  }
  if (chapter !== undefined) p.chapter = chapter;
  if (p.correct > p.attempted) p.correct = p.attempted;
  p.updatedAt = new Date();
  await log.save();
  res.json({ day: await fullDay(date) });
});

router.put('/:date/note', requireEditor, async (req, res) => {
  const date = checkDate(req.params.date);
  const { dayNote } = z.object({ dayNote: z.string().max(5000) }).parse(req.body);
  await DailyLog.updateOne({ date }, { $set: { dayNote } }, { upsert: true });
  res.json({ day: await fullDay(date) });
});

export default router;
