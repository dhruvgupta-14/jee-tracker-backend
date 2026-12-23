import { Router } from 'express';
import { z } from 'zod';
import { Settings, getSettings } from '../models/Settings.js';
import { requireMentor } from '../middleware/auth.js';
import { isDateStr } from '../lib/dates.js';

const router = Router();

const view = (s) => ({
  guidance: s.guidance || '',
  targetMinutes: s.targetMinutes || 0,
  lecturesPerSubject: s.lecturesPerSubject,
  practiceSessions: s.practiceSessions,
  weights: s.weights,
  targetDate: s.targetDate,
  restDay: s.restDay,
});

router.get('/', async (req, res) => {
  res.json({ settings: view(await getSettings()) });
});

const weight = z.number().min(0).max(100);
const schema = z.object({
  targetMinutes: z.number().int().min(0).max(1440).optional(),
  lecturesPerSubject: z.number().int().min(0).max(10).optional(),
  practiceSessions: z.number().int().min(1).max(6).optional(),
  weights: z
    .object({ lectures: weight, classNotes: weight, sheet: weight, pyq: weight, shortNotes: weight })
    .optional(),
  targetDate: z.union([z.string().refine(isDateStr, 'Date must be YYYY-MM-DD'), z.literal('')]).optional(),
  restDay: z.number().int().min(0).max(6).nullable().optional(),
});

router.put('/guidance', requireMentor, async (req, res) => {
  const { guidance } = z.object({ guidance: z.string().trim().max(500) }).parse(req.body);
  const settings = await Settings.findOneAndUpdate(
    { key: 'main' }, { $set: { guidance } }, { upsert: true, returnDocument: 'after', runValidators: true },
  ).lean();
  res.locals.changeLabel = guidance ? 'Mentor message' : 'Cleared mentor message';
  res.json({ settings: view(settings) });
});

// Both accounts can change plan settings.
router.put('/', async (req, res) => {
  const body = schema.parse(req.body);
  await getSettings();
  const updated = await Settings.findOneAndUpdate(
    { key: 'main' },
    { $set: body },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  res.json({ settings: view(updated) });
});

export default router;
