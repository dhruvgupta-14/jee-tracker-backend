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
  lecture: Number, practice: Number, kind: String,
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
  if (task.lecture && (!task.chapterId || task.practice)) throw badRequest('Select one lecture');
  if (task.practice && !task.date) throw badRequest('Practice needs a date');
  if (task.chapterId) {
    const chapter = await Chapter.findOne({ _id: task.chapterId, ...syllabusFilter() }).lean();
    if (!chapter || chapter.subject !== task.subject || task.lecture > chapter.totalLectures) {
      throw badRequest('Review subject, chapter and lecture');
    }
  }
}

router.get('/', async (req, res) => {
  const tasks = await Task.find().sort({ rank: 1, createdAt: 1 }).lean();
  const [chs, logs] = await Promise.all([
    Chapter.find({ _id: { $in: tasks.filter(t => t.lecture).map(t => t.chapterId) } }).select('lectures.no lectures.done').lean(),
    DailyLog.find({ date: { $in: tasks.filter(t => t.practice).map(t => t.date) } }).select('date practice.slot practice.done').lean(),
  ]);
  for (const t of tasks) {
    if (t.status === 'dismissed') continue;
    const done = t.lecture ? chs.find(c => String(c._id) === t.chapterId)?.lectures.some(l => l.no === t.lecture && l.done)
      : t.practice ? logs.find(l => l.date === t.date)?.practice.some(p => p.slot === t.practice && p.done) : null;
    if (t.lecture || t.practice) t.status = done ? 'done' : t.status === 'doing' ? 'doing' : 'todo';
  }
  res.json({ tasks });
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
  if ((task.lecture || task.practice) && task.status === 'done') {
    if (patch.status === 'done') throw badRequest('Complete the linked session instead');
    task.status = 'todo';
  }
  await validate(task);
  task.updatedBy = req.user.name;
  await task.save();
  res.locals.changeLabel = task.title;
  res.json({ task });
});

export default router;
