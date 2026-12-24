import { Router } from 'express';
import { z } from 'zod';
import { DailyLog, PRACTICE_TYPES, SESSION_TYPES, SLEEP_TYPES, CLOCK_TIME } from '../models/DailyLog.js';
import { Chapter } from '../models/Chapter.js';
import { getSettings } from '../models/Settings.js';
import { requireEditor } from '../middleware/auth.js';
import { addDays, clockTime, isDateStr, todayStr } from '../lib/dates.js';
import { badRequest, notFound } from '../lib/errors.js';
import { SUBJECTS, syllabusFilter } from '../data/syllabus.js';

const router = Router();

function checkDate(date) {
  if (!isDateStr(date)) throw badRequest('Date must be YYYY-MM-DD');
  if (date > todayStr()) throw badRequest("Can't log a future day");
  return date;
}

function clockMinutes(time) {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

const duration = s => clockMinutes(s.end) - clockMinutes(s.start);
const sleepMinutes = s => duration(s) + (s.start > s.end ? 1440 : 0);

function sleepSummary(entries) {
  if (!entries?.length) return null;
  const totals = { night: 0, nap: 0 };
  for (const entry of entries) totals[entry.type] += sleepMinutes(entry);
  return totals;
}

export function daySummary(log) {
  const lecturesBySubject = Object.fromEntries(SUBJECTS.map((s) => [s, 0]));
  for (const l of log?.lectures || []) lecturesBySubject[l.subject] = (lecturesBySubject[l.subject] || 0) + 1;
  const sessions = log.sessions || [];
  let practiceDone = (log?.practice || []).filter((p) => p.done).length;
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
  // Previously logged minutes have no time range. Keep them as a fallback
  // on days with no timed sessions, so the same work cannot be added twice.
  const measured = (log.lectures || []).some(l => l.minutes != null) || practiceMinutes > 0;
  const legacyMinutes = measured ? lectureMinutes + practiceMinutes : null;
  let minutes = legacyMinutes;
  if (sessions.length) {
    minutes = lectureMinutes = practiceMinutes = revision = practiceDone = 0;
    for (const stats of Object.values(subjectStats)) stats.minutes = 0;
    for (const s of sessions) {
      const elapsed = duration(s);
      minutes += elapsed;
      subjectStats[s.subject].minutes += elapsed;
      if (s.type === 'lecture') lectureMinutes += elapsed;
      if (s.type === 'revision') revision += elapsed;
      if (s.type === 'practice') {
        practiceDone++;
        practiceMinutes += elapsed;
      }
    }
  }
  return {
    minutes, legacyMinutes, sessionCount: sessions.length,
    sleep: sleepSummary(log.sleep),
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
  const [log, settings, unfinished] = await Promise.all([
    DailyLog.findOne({ date }).lean(), getSettings(),
    date === todayStr() && DailyLog.findOne({ date: { $lt: date }, 'activeSession.start': { $exists: true } })
      .sort({ date: -1 }).select('date').lean(),
  ]);
  const summary = daySummary(log || { date });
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
    activeSession: log?.activeSession ? {
      id: String(log.activeSession._id), start: log.activeSession.start, startSecond: log.activeSession.startSecond,
    } : null,
    unfinishedDate: unfinished?.date || null,
    sleep: (log?.sleep || []).map(s => ({
      id: String(s._id), type: s.type, start: s.start, end: s.end, minutes: sleepMinutes(s),
    })).sort((a,b) => a.end.localeCompare(b.end)),
    sessions: (log?.sessions || []).map(s => ({
      id: String(s._id), subject: s.subject, topic: s.topic, type: s.type,
      start: s.start, end: s.end, minutes: duration(s),
    })).sort((a,b) => a.start.localeCompare(b.start)),
    minutes: summary.minutes,
    legacyMinutes: summary.legacyMinutes,
    lectureMinutes: summary.lectureMinutes,
    practiceMinutes: summary.practiceMinutes,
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

// Analytics measures only recorded time intervals, including on dates with legacy minutes.
router.get('/sessions', async (req, res) => {
  const from = checkDate(req.query.from);
  const to = checkDate(req.query.to);
  if (from > to) throw badRequest('Start date must be on or before the end date');
  const logs = await DailyLog.find({ date: { $gte: from, $lte: to }, 'sessions.0': { $exists: true } })
    .select('date sessions.start sessions.end sessions.subject sessions.type')
    .sort({ date: 1 }).lean();
  res.json({ sessions: logs.flatMap(log => log.sessions.map(s => ({
    date: log.date, subject: s.subject, type: s.type, minutes: duration(s),
  }))) });
});

router.get('/:date', async (req, res) => {
  res.json({ day: await fullDay(checkDate(req.params.date)) });
});

const sleepInput = z.object({
  type: z.enum(SLEEP_TYPES),
  start: z.string().regex(CLOCK_TIME, 'Use HH:mm'),
  end: z.string().regex(CLOCK_TIME, 'Use HH:mm'),
}).refine(s => s.start !== s.end, 'Sleep and wake-up times must differ.')
  .refine(s => s.type !== 'nap' || s.start < s.end, 'A nap must end later on the same day.');

// Compare neighboring logs too. A night ending tomorrow may start on this date.
function interval(date, entry) {
  const startDay = entry.start > entry.end ? addDays(date, -1) : date;
  return { start: startDay + 'T' + entry.start, end: date + 'T' + entry.end };
}

async function writeSleep(req, res) {
  const date = checkDate(req.params.date);
  const { id } = req.params;
  const log = (await DailyLog.findOne({ date })) || new DailyLog({ date });
  const existing = id && log.sleep.id(id);
  if (id && !existing) throw notFound('Sleep entry not found');
  if (req.method === 'DELETE') {
    existing.deleteOne();
  } else {
    const input = sleepInput.parse(req.body);
    if (date === todayStr() && input.end > clockTime().slice(0,5)) {
      throw badRequest('Wake-up time is still in the future.');
    }
    const candidate = interval(date, input);
    const neighbors = await DailyLog.find({ date: { $in: [addDays(date, -1), addDays(date, 1)] } })
      .select('date sleep').lean();
    for (const day of [log, ...neighbors]) {
      for (const entry of day.sleep || []) {
        if (entry === existing) continue;
        const other = interval(day.date, entry);
        if (candidate.start < other.end && other.start < candidate.end) {
          throw badRequest('This overlaps another sleep entry.');
        }
      }
    }
    if (existing) existing.set(input);
    else log.sleep.push(input);
  }
  await log.save();
  res.locals.changeLabel = 'Sleep · ' + date;
  res.status(id ? 200 : 201).json({ day: await fullDay(date) });
}

router.post('/:date/sleep', requireEditor, writeSleep);
router.put('/:date/sleep/:id', requireEditor, writeSleep);
router.delete('/:date/sleep/:id', requireEditor, writeSleep);

const startInput = z.object({ start: z.string().regex(CLOCK_TIME, 'Use HH:mm') });

router.post('/:date/active-session', requireEditor, async (req, res) => {
  const date = checkDate(req.params.date);
  const { start } = startInput.parse(req.body);
  const now = clockTime();
  if (date !== todayStr() || start > now.slice(0,5)) throw badRequest('Choose a start time today up to now.');
  const log = (await DailyLog.findOne({ date })) || new DailyLog({ date });
  if (log.activeSession) throw badRequest('A session is already running. Refresh to see it.');
  if (log.sessions.some(s => s.end > start)) throw badRequest('Start after the last saved session.');
  log.activeSession = { start, startSecond: start === now.slice(0,5) ? Number(now.slice(-2)) : 0 };
  await log.save();
  res.locals.changeLabel = 'Started session · ' + date;
  res.status(201).json({ day: await fullDay(date) });
});

function checkActive(log, id) {
  if (!log?.activeSession || String(log.activeSession._id) !== id) {
    throw badRequest('This session is no longer running. Refresh to see the latest log.');
  }
}

router.delete('/:date/active-session/:id', requireEditor, async (req, res) => {
  const date = checkDate(req.params.date);
  const log = await DailyLog.findOne({ date });
  checkActive(log, req.params.id);
  log.activeSession = undefined;
  await log.save();
  res.locals.changeLabel = 'Discarded session · ' + date;
  res.json({ day: await fullDay(date) });
});

const sessionInput = z.object({
  start: z.string().regex(CLOCK_TIME, 'Use HH:mm'),
  end: z.string().regex(CLOCK_TIME, 'Use HH:mm'),
  subject: z.enum(SUBJECTS),
  topic: z.string().trim().min(1, 'Enter a topic').max(160),
  type: z.enum(SESSION_TYPES),
}).refine(s => s.end > s.start, 'End time must be after start time on the same day');

async function writeSession(req, res) {
  const date = checkDate(req.params.date);
  const log = (await DailyLog.findOne({ date })) || new DailyLog({ date });
  const { id } = req.params;
  const existing = id && log.sessions.id(id);
  if (id && !existing) throw notFound('Session not found');

  if (req.method === 'DELETE') {
    existing.deleteOne();
  } else {
    const input = sessionInput.parse(req.body);
    if (log.sessions.some(s => s !== existing && s.start < input.end && input.start < s.end)) {
      throw badRequest('This time overlaps another study session');
    }
    // Complete the exact draft in the same atomic day write as the new interval.
    if (!id && req.body.activeId !== undefined) {
      checkActive(log, req.body.activeId);
      log.activeSession = undefined;
    } else if (log.activeSession && input.end > log.activeSession.start) {
      throw badRequest('This time overlaps the running session.');
    }
    if (existing) existing.set(input);
    else log.sessions.push(input);
  }

  // DailyLog optimistic concurrency protects the overlap check across accounts.
  await log.save();
  res.locals.changeLabel = 'Study session · ' + date;
  res.status(id ? 200 : 201).json({ day: await fullDay(date) });
}

router.post('/:date/sessions', requireEditor, writeSession);
router.put('/:date/sessions/:id', requireEditor, writeSession);
router.delete('/:date/sessions/:id', requireEditor, writeSession);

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
