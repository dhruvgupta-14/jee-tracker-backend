import { Change } from './models/Change.js';
import { User } from './models/User.js';
import schedule from './routes/schedule.js';
import tasks from './routes/tasks.js';
import study from './routes/study.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { config } from './config.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import chapterRoutes from './routes/chapters.js';
import dailyRoutes from './routes/daily.js';
import commentRoutes from './routes/comments.js';
import settingsRoutes from './routes/settings.js';
import dashboardRoutes from './routes/dashboard.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind Render's proxy (needed for rate limiting by IP)
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // Allow non-browser requests (no Origin) and the configured frontend(s).
        if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  // Public
  app.get('/', (req, res) => res.json({ name: 'jee-tracker-api', ok: true }));
  app.get('/api/health', (req, res) => {
    // Verify the deployed backend without signing in or touching study records.
    const sha = process.env.RENDER_GIT_COMMIT;
    const build = /^[a-f0-9]{40}$/i.test(sha) ? sha.slice(0, 7) : undefined;
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected', build });
  });
  app.use('/api/auth', authRoutes);

  // Keep edits by the mentor separate from the student's own activity.
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const send = res.json.bind(res);
      // Wait before clients refresh history. Never retry a saved edit if logging fails.
      res.json = async data => {
        if (!req.user || res.statusCode >= 300) return send(data);
        try {
          await Change.create({ actor: req.user.name, role: req.user.role, method: req.method,
            path: req.originalUrl.split('?')[0], label: res.locals.changeLabel });
          if (req.user.role === 'student') await User.updateOne({ _id: req.user.id }, { lastActiveAt: new Date() });
        } catch (err) { console.error('Change log failed', err.message); }
        return send(data);
      };
    }
    next();
  });
  app.get('/api/changes', requireAuth, async (req, res) => {
    res.json({ changes: await Change.find().sort({ createdAt: -1 }).limit(50).lean() });
  });

  // Logged in
  app.use('/api/study', requireAuth, study);
  app.use('/api/tasks', requireAuth, tasks);
  app.use('/api/schedule', requireAuth, schedule);
  app.use('/api/chapters', requireAuth, chapterRoutes);
  app.use('/api/daily', requireAuth, dailyRoutes);
  app.use('/api/comments', requireAuth, commentRoutes);
  app.use('/api/settings', requireAuth, settingsRoutes);
  app.use('/api/dashboard', requireAuth, dashboardRoutes);

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
      return res.status(400).json({ error: `${where}${first?.message || 'Invalid input'}` });
    }
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    if (err.name === 'VersionError' || err.code === 11000) {
      return res.status(409).json({ error: 'The record changed. Refresh and try again.' });
    }
    if (err.name === 'CastError') return res.status(400).json({ error: 'Invalid id' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong on the server' });
  });

  return app;
}
