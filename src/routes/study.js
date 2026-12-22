import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import { Chapter } from '../models/Chapter.js';
import { syllabusFilter } from '../data/syllabus.js';
import { todayStr, isDateStr } from '../lib/dates.js';
import { notFound, badRequest } from '../lib/errors.js';

const router = Router();
const Entry = mongoose.model('StudyEntry', new mongoose.Schema({
  chapter: { type: mongoose.Schema.Types.ObjectId, index: true },
  kind: String, year: Number, date: String, reference: String, attempted: Number, correct: Number,
  skipped: Number, confidence: String, author: String,
  retries: [{ date: String, solved: Boolean, by: String }],
}, { timestamps: true, optimisticConcurrency: true }));
const count = z.number().int().min(0).max(100000);
const schema = z.object({
  kind: z.enum(['JEE Main', 'JEE Advanced', 'Chapter test', 'Mixed test', 'Mistake', 'Revision']),
  date: z.string().refine(d => isDateStr(d) && d <= todayStr(), 'Choose today or a past date'),
  year: z.number().int().min(1960).max(2100).nullable(),
  attempted: count, correct: count, skipped: count, reference: z.string().trim().max(2000),
  confidence: z.enum(['', 'Low', 'Medium', 'High']),
});

router.get('/:chapter', async (req, res) => {
  const entries = await Entry.find({ chapter: req.params.chapter }).sort({ date: -1, createdAt: -1 }).lean();
  res.json({ entries });
});

router.post('/:chapter', async (req, res) => {
  const data = schema.parse(req.body);
  if (data.correct > data.attempted) throw badRequest('Correct answers exceed attempts');
  if (data.kind.startsWith('JEE') && (!data.year || data.year > Number(data.date.slice(0,4)))) {
    throw badRequest('Select a valid paper year');
  }
  if (['Mistake', 'Revision'].includes(data.kind) ? !data.reference : !data.attempted && !data.skipped) {
    throw badRequest('Add a reference for a mistake or revision, or enter question counts for a test');
  }
  const chapter = await Chapter.findOne({ _id: req.params.chapter, ...syllabusFilter() }).select('name').lean();
  if (!chapter) throw notFound('Chapter not found');
  res.locals.changeLabel = chapter.name + ' · ' + data.kind;
  const entry = await Entry.create({ ...data, chapter: chapter._id, author: req.user.name });
  res.status(201).json({ entry });
});

router.put('/:chapter/:id/retry', async (req, res) => {
  const { solved } = z.object({ solved: z.boolean() }).parse(req.body);
  const entry = await Entry.findOne({ _id: req.params.id, chapter: req.params.chapter, kind: 'Mistake' });
  if (!entry) throw notFound('Mistake not found');
  entry.retries.push({ solved, by: req.user.name, date: todayStr() });
  await entry.save();
  res.json({ entry });
});

router.delete('/:chapter/:id', async (req, res) => {
  const item = await Entry.findOneAndDelete({ _id: req.params.id, chapter: req.params.chapter });
  if (!item) throw notFound('Entry not found');
  res.locals.changeLabel = 'Removed ' + item.kind;
  res.json({ ok: true });
});
export default router;
