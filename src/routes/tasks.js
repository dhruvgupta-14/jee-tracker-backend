import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Chapter } from '../models/Chapter.js';
import { DailyLog } from '../models/DailyLog.js';
import { SUBJECTS, syllabusFilter } from '../data/syllabus.js';
import { isDateStr } from '../lib/dates.js';
import { badRequest, notFound } from '../lib/errors.js';

const router = Router();
const Task = mongoose.model('Task', new mongoose.Schema({
  title: String, date: String, originalDate: String, note: String, subject: String, chapterId: String,
  priority: String, author: String, mentor: Boolean, updatedBy: String, status: String, rank: Number,
  lecture: Number, practice: Number, kind: String, manualStatus: Boolean,
}, { timestamps: true, optimisticConcurrency: true }));

const fields = z.object({
  title: z.string().trim().min(1).max(200),
  note: z.string().max(2000),
  date: z.union([z.literal(''), z.string().refine(isDateStr)]),
  subject: z.enum([...SUBJECTS, '']),
  chapterId: z.string().max(24),
  priority: z.enum(['Low', 'Normal', 'High']),
  status: z.enum(['todo', 'doing', 'done', 'dismissed']),
  rank: z.number().finite(),
  lecture: z.number().int().min(0).max(1000),
  practice: z.number().int().min(0).max(6),
  kind: z.enum(['Task', 'Doubt', 'Revision', 'Practice set']),
});

async function validate(task) {
  if (task.kind === 'Practice set' && (!task.chapterId || task.lecture)) {
    throw badRequest('Choose a chapter for this set. Only practice slots can be linked.');
  }
  if (task.lecture && (!task.chapterId || task.practice)) throw badRequest('Select one lecture');
  if (task.practice && !task.date) throw badRequest('Practice needs a date');
  if (task.chapterId) {
    const chapter = await Chapter.findOne({ _id: task.chapterId, ...syllabusFilter() }).lean();
    // A cancelled lecture must not prevent checking off an existing to-do.
    const newLink = !task.isModified || task.isModified('lecture') || task.isModified('chapterId');
    if (!chapter || chapter.subject !== task.subject || (newLink && task.lecture > chapter.totalLectures)) {
      throw badRequest('Review subject, chapter and lecture');
    }
  }
}

async function listTasks(filter = {}) {
  const tasks = await Task.find(filter).sort({ rank: 1, createdAt: 1 }).lean();
  const [chs, logs] = await Promise.all([
    Chapter.find({ _id: { $in: tasks.filter(t => t.lecture).map(t => t.chapterId) } }).select('lectures.no lectures.done').lean(),
    DailyLog.find({ date: { $in: tasks.filter(t => t.practice).map(t => t.date) } }).select('date practice.slot practice.done practice.chapter practice.subject').lean(),
  ]);
  for (const t of tasks) {
    if (t.manualStatus || t.status === 'dismissed') continue;
    const done = t.lecture ? chs.find(c => String(c._id) === t.chapterId)?.lectures.some(l => l.no === t.lecture && l.done)
      : t.practice ? logs.find(l => l.date === t.date)?.practice.some(p => p.slot === t.practice && p.done && (!t.chapterId || String(p.chapter) === t.chapterId) && (!t.subject || t.subject === p.subject)) : null;
    if (t.lecture || t.practice) t.status = done ? 'done' : t.status === 'doing' ? 'doing' : 'todo';
  }
  return tasks;
}

// Apply assigned sets only to response objects. Existing sheet counts remain intact.
export async function withPracticeSets(chapters) {
  const tasks = await listTasks({ kind: 'Practice set', status: { $ne: 'dismissed' },
    chapterId: { $in: chapters.map(c => String(c._id)) } });
  for (const chapter of chapters) {
    const assigned = tasks.filter(t => t.chapterId === String(chapter._id));
    if (!assigned.length || chapter.manualPractice) continue;
    const done = assigned.filter(t => t.status === 'done').length;
    chapter.stages.sheet = { ...chapter.stages.sheet, doneCount: done, totalCount: assigned.length,
      status: done === assigned.length ? 'done' : assigned.some(t => t.status !== 'todo') ? 'doing' : 'todo' };
    chapter.practiceSets = assigned.map(t => ({ id: t._id, title: t.title, status: t.status }));
  }
  return chapters;
}

router.get('/', async (req, res) => {
  res.json({ tasks: await listTasks() });
});

router.post('/', async (req, res) => {
  const data = fields.parse({ note: '', subject: '', chapterId: '', priority: 'Normal', date: '', kind: 'Task',
    lecture: 0, practice: 0, ...req.body, rank: Date.now(), status: 'todo' });
  await validate(data);
  const task = await Task.create({ ...data, originalDate: data.date, author: req.user.name,
    mentor: req.user.role === 'viewer', updatedBy: req.user.name });
  res.locals.changeLabel = task.title;
  res.status(201).json({ task });
});

router.put('/:id', async (req, res) => {
  const task = await Task.findById(req.params.id);
  if (!task) throw notFound('Task not found');
  const patch = fields.partial().parse(req.body);
  task.set(patch);
  // Old links still supply completion until someone checks the task directly.
  // Preserve the link and never change lecture history from a checklist action.
  if (patch.status && (task.lecture || task.practice)) task.manualStatus = true;
  await validate(task);
  task.updatedBy = req.user.name;
  await task.save();
  res.locals.changeLabel = task.title;
  res.json({ task });
});

export default router;
