import { withPracticeSets } from './tasks.js';
import { Router } from 'express';
import { Chapter, STAGES } from '../models/Chapter.js';
import { DailyLog } from '../models/DailyLog.js';
import { User } from '../models/User.js';
import { Comment } from '../models/Comment.js';
import { getSettings } from '../models/Settings.js';
import { SUBJECTS, syllabusFilter } from '../data/syllabus.js';
import { addDays, diffDays, todayStr, weekday } from '../lib/dates.js';
import { coreComplete, doneLectureNos, lastLectureAt } from '../lib/progress.js';
import { daySummary } from './daily.js';

const router = Router();

const PACE_WINDOW = 14; // days used to measure current pace
const HEATMAP_DAYS = 140;

function isActive(d) {
  return d && (d.lectures > 0 || d.practiceDone > 0 || d.sessionCount > 0);
}

function computeStreaks(byDate, today, restDay) {
  const isRest = (d) => restDay !== null && restDay !== undefined && weekday(d) === restDay;

  // Current streak: today counts if active; if not, the streak is still alive from yesterday.
  let current = 0;
  let d = isActive(byDate.get(today)) ? today : addDays(today, -1);
  for (let guard = 0; guard < 5000; guard++) {
    if (isActive(byDate.get(d))) current++;
    else if (!isRest(d)) break;
    d = addDays(d, -1);
  }

  // Longest streak over all history.
  const activeDates = [...byDate.keys()].filter((k) => isActive(byDate.get(k))).sort();
  let longest = 0;
  if (activeDates.length) {
    let run = 0;
    for (let day = activeDates[0]; day <= today; day = addDays(day, 1)) {
      if (isActive(byDate.get(day))) {
        run++;
        longest = Math.max(longest, run);
      } else if (!isRest(day) && day !== today) {
        run = 0;
      }
    }
  }
  return { current, longest: Math.max(longest, current) };
}

router.get('/', async (req, res) => {
  const today = todayStr();
  const [settings, chapters, logs, student, recentComments] = await Promise.all([
    getSettings(),
    Chapter.find(syllabusFilter()).sort({ classLevel: 1, subject: 1, order: 1 }).lean(),
    DailyLog.find().sort({ date: 1 }).lean(),
    User.findOne({ role: 'student' }).select('name lastActiveAt').lean(),
    Comment.find().sort({ createdAt: -1 }).limit(5).lean(),
  ]);

  await withPracticeSets(chapters);
  const byDate = new Map(logs.map((l) => [l.date, daySummary(l)]));
  const targetDate = settings.targetDate || null;
  const daysToTarget = targetDate ? diffDays(today, targetDate) : null;

  // ----- Per subject -----
  const windowStart = addDays(today, -(PACE_WINDOW - 1));
  const subjects = SUBJECTS.map((subject) => {
    const chs = chapters.filter((c) => c.subject === subject);
    const totalLectures = chs.reduce((a, c) => a + c.totalLectures, 0);
    const doneLectures = chs.reduce((a, c) => a + doneLectureNos(c).length, 0);
    const stagesDone = Object.fromEntries(
      STAGES.map((s) => [s, chs.filter((c) => c.stages?.[s]?.status === 'done').length]),
    );

    let recent = 0;
    for (const [date, d] of byDate) {
      if (date >= windowStart && date <= today) recent += d.lecturesBySubject[subject] || 0;
    }
    const pace = recent / PACE_WINDOW; // lectures per day
    const remaining = totalLectures - doneLectures;
    const projectedFinish =
      remaining === 0 ? today : pace > 0 ? addDays(today, Math.ceil(remaining / pace)) : null;
    const requiredPace = daysToTarget !== null && daysToTarget > 0 ? remaining / daysToTarget : null;

    // Prefer recent work, then chapters started before tracking began.
    const unfinished = chs.filter((c) => doneLectureNos(c).length < c.totalLectures);
    let current = null;
    for (const c of unfinished) {
      const at = lastLectureAt(c);
      if (at && (!current || at > current.at)) current = { c, at };
    }
    const currentCh = current?.c || unfinished.find((c) => c.started) || unfinished[0] || null;

    return {
      subject,
      chapters: chs.length,
      chaptersComplete: chs.filter((c) => coreComplete(c)).length,
      totalLectures,
      doneLectures,
      completion: totalLectures ? Math.round(100 * doneLectures / totalLectures) : 0,
      stagesDone,
      pace: Math.round(pace * 100) / 100,
      requiredPace: requiredPace === null ? null : Math.round(requiredPace * 100) / 100,
      projectedFinish,
      onTrack: remaining === 0 ? true : projectedFinish && targetDate ? projectedFinish <= targetDate : null,
      currentChapter: currentCh
        ? {
            id: String(currentCh._id),
            name: currentCh.name,
            lecturesDone: doneLectureNos(currentCh).length,
            totalLectures: currentCh.totalLectures,
          }
        : null,
    };
  });

  const totalLectures = subjects.reduce((a, s) => a + s.totalLectures, 0);
  const doneLectures = subjects.reduce((a, s) => a + s.doneLectures, 0);
  const overallCompletion = totalLectures ? Math.round(100 * doneLectures / totalLectures) : 0;

  // ----- Backlog: all lectures watched, but practice/notes still pending -----
  const stageLabel = { classNotes: 'Class notes', sheet: 'Practice', pyq: 'PYQ', shortNotes: 'Short notes' };
  const backlog = chapters
    .filter((c) => doneLectureNos(c).length >= c.totalLectures)
    .map((c) => ({
      id: String(c._id),
      name: c.name,
      subject: c.subject,
      pending: ['sheet', 'shortNotes'].filter((s) => c.stages?.[s]?.status !== 'done').map((s) => stageLabel[s]),
    }))
    .filter((c) => c.pending.length > 0);

  // ----- Today -----
  const t = byDate.get(today);
  const todayView = {
    date: today,
    lecturesBySubject: t?.lecturesBySubject || Object.fromEntries(SUBJECTS.map((s) => [s, 0])),
    lectures: t?.lectures || 0,
    practiceDone: t?.practiceDone || 0,
    minutes: t?.minutes ?? null,
    practiceMinutes: t?.practiceMinutes || 0,
    lecturesTarget: settings.lecturesPerSubject * SUBJECTS.length,
    lecturesPerSubject: settings.lecturesPerSubject,
    practiceTarget: settings.practiceSessions,
  };

  // ----- Heatmap (starts on a Monday) -----
  let start = addDays(today, -(HEATMAP_DAYS - 1));
  start = addDays(start, -((weekday(start) + 6) % 7));
  const heatmap = [];
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const s = byDate.get(d);
    heatmap.push({ date: d, lectures: s?.lectures || 0, practice: s?.practiceDone || 0, sessions: s?.sessionCount || 0, minutes: s?.minutes ?? null });
  }

  // ----- Last 7 days -----
  const last7 = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, -i);
    const s = byDate.get(d);
    last7.push({
      date: d,
      lecturesBySubject: s?.lecturesBySubject || Object.fromEntries(SUBJECTS.map((x) => [x, 0])),
      lectures: s?.lectures || 0,
      practiceDone: s?.practiceDone || 0,
      minutes: s?.minutes ?? null,
      practiceMinutes: s?.practiceMinutes || 0,
      hasNote: Boolean(s?.hasNote),
    });
  }

  res.json({
    today: todayView,
    student: student ? { name: student.name, lastActiveAt: student.lastActiveAt } : null,
    streak: computeStreaks(byDate, today, settings.restDay),
    overall: { totalLectures, doneLectures, completion: overallCompletion, chapters: chapters.length },
    targetDate,
    daysToTarget,
    subjects,
    backlog,
    heatmap,
    last7,
    recentComments: recentComments.map((c) => ({
      id: String(c._id),
      authorName: c.authorName,
      authorRole: c.authorRole,
      targetType: c.targetType,
      targetId: c.targetId,
      text: c.text,
      createdAt: c.createdAt,
    })),
  });
});

export default router;
