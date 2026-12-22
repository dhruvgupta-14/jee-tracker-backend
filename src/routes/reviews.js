import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import { requireMentor } from '../middleware/auth.js';
import { isDateStr, weekday } from '../lib/dates.js';

const Review = mongoose.model('Review', new mongoose.Schema({
  week: { type: String, unique: true }, wins: String, obstacles: String, priorities: String,
  message: String, author: String,
}, { timestamps: true }));

const router = Router();
router.get('/', async (req, res) => {
  res.json({ reviews: await Review.find().sort({ week: -1 }).lean() });
});

router.put('/:week', requireMentor, async (req, res) => {
  const week = z.string().refine(d => isDateStr(d) && weekday(d) === 1).parse(req.params.week);
  const field = z.string().trim().max(2000);
  const body = z.object({ wins: field, obstacles: field, priorities: field, message: field.min(1) }).parse(req.body);
  const review = await Review.findOneAndUpdate({ week }, { $set: { ...body, author: req.user.name } },
    { upsert: true, returnDocument: 'after' });
  res.locals.changeLabel = 'Weekly review · ' + week;
  res.json({ review });
});
export default router;
