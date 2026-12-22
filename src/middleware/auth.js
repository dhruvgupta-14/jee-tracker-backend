import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { User } from '../models/User.js';

export function signToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role, name: user.name }, config.jwtSecret, {
    expiresIn: '60d',
  });
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please log in' });
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    req.userId = payload.sub;
  } catch {
    return res.status(401).json({ error: 'Session expired, please log in again' });
  }
  const account = await User.findById(req.userId).select('name role email').lean();
  const configured = account && config.accounts[account.role];
  if (!account || (configured && configured.email !== account.email)) {
    return res.status(401).json({ error: 'Please log in again' });
  }
  req.user = { id: String(account._id), role: account.role, name: account.name };
  return next();
}

export function requireEditor(req, res, next) {
  if (!['student', 'viewer'].includes(req.user.role)) return res.sendStatus(403);
  next();
}

export function requireMentor(req, res, next) {
  if (req.user.role !== 'viewer') return res.status(403).json({ error: 'Mentor access required' });
  next();
}
