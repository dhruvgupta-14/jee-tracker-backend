import { Router } from 'express';
import { z } from 'zod';
import { Comment } from '../models/Comment.js';
import { notFound, HttpError } from '../lib/errors.js';

const router = Router();

const view = (c) => ({
  id: String(c._id),
  authorId: String(c.author),
  authorName: c.authorName,
  authorRole: c.authorRole,
  targetType: c.targetType,
  targetId: c.targetId,
  text: c.text,
  createdAt: c.createdAt,
});

router.get('/', async (req, res) => {
  const { targetType, targetId = '' } = z
    .object({ targetType: z.enum(['day', 'chapter', 'general']), targetId: z.string().optional() })
    .parse(req.query);
  const list = await Comment.find({ targetType, targetId }).sort({ createdAt: 1 }).lean();
  res.json({ comments: list.map(view) });
});

router.get('/recent', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 10, 50);
  const list = await Comment.find().sort({ createdAt: -1 }).limit(limit).lean();
  res.json({ comments: list.map(view) });
});

// Both accounts can comment (so it works as a two-way conversation).
router.post('/', async (req, res) => {
  const body = z
    .object({
      targetType: z.enum(['day', 'chapter', 'general']),
      targetId: z.string().max(100).default(''),
      text: z.string().trim().min(1).max(2000),
    })
    .parse(req.body);
  const c = await Comment.create({
    ...body,
    author: req.user.id,
    authorName: req.user.name,
    authorRole: req.user.role,
  });
  res.status(201).json({ comment: view(c) });
});

router.delete('/:id', async (req, res) => {
  const c = await Comment.findById(req.params.id);
  if (!c) throw notFound('Comment not found');
  if (String(c.author) !== req.user.id) throw new HttpError(403, 'You can only delete your own comments');
  await c.deleteOne();
  res.json({ ok: true });
});

export default router;
