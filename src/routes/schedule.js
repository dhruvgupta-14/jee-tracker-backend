import { Router } from 'express';
import course from '../data/class11-schedule.json' with { type: 'json' };
import { Chapter } from '../models/Chapter.js';
import { SUBJECTS, syllabusFilter } from '../data/syllabus.js';
import { addDays, todayStr, weekday } from '../lib/dates.js';
import { getSettings } from '../models/Settings.js';

const router = Router();
const { liveCourse } = course;
const lessons = new Map(liveCourse.lessons.map(l => [l.chapterLecture, l]));

// One row per syllabus lecture. Only the provider's live dates are fixed.
// A completion without a study date counts toward progress, never daily activity.
export function scheduleRows(chapters, today = todayStr(), restDay = null) {
  const rows = [];
  for (const subject of SUBJECTS) {
    const occupied = new Set();
    const catchUp = [];
    const recordings = [];
    const ordered = chapters.filter(c => c.subject === subject).sort((a, b) => a.order - b.order);
    for (const c of ordered) {
      const history = new Map(c.lectures.map(l => [l.no, l]));
      for (let no = 1; no <= c.totalLectures; no++) {
        const entry = history.get(no);
        const live = c.key === liveCourse.chapterKey ? lessons.get(no) : null;
        const done = Boolean(entry?.done);
        const doneOn = done ? entry.doneOn || null : null;
        const row = {
          id: c.key + '-' + no, chapterId: String(c._id), name: c.name, subject, branch: c.branch, no,
          live, original: live?.date ?? null, done, doneOn, date: doneOn,
        };
        rows.push(row);
        if (done) {
          if (doneOn === today) occupied.add(today);
        } else if (live?.reportedWatched && !entry) {
          // A one-time confirmation is pending. An explicit undo takes precedence.
          row.needsConfirmation = true;
        } else if (live && live.date >= today) {
          row.date = live.date;
          occupied.add(live.date);
        } else if (live) {
          catchUp.push(row);
        } else {
          recordings.push(row);
        }
      }
    }

    let date = today;
    for (const row of [...catchUp, ...recordings]) {
      while (occupied.has(date) || weekday(date) === restDay) date = addDays(date, 1);
      row.date = date;
      date = addDays(date, 1);
    }
  }
  return rows.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

router.get('/', async (req, res) => {
  const [chapters, settings] = await Promise.all([
    Chapter.find(syllabusFilter()).select('key name subject branch order totalLectures lectures.no lectures.done lectures.doneOn').lean(),
    getSettings(),
  ]);
  const today = todayStr();
  const { restDay } = settings;
  res.json({ today, startsOn: course.asOf, restDay, rows: scheduleRows(chapters, today, restDay) });
});

export default router;
