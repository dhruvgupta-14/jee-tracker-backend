import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { SYLLABUS } from '../data/syllabus.js';
import { Chapter } from '../models/Chapter.js';
import { User } from '../models/User.js';
import { getSettings } from '../models/Settings.js';

/** Insert/refresh syllabus chapters. Never touches progress fields. */
export async function syncSyllabus() {
  for (const ch of SYLLABUS) {
    // The syllabus supplies the initial count. Teachers may change it mid-course.
    const { key, totalLectures, ...fields } = ch;
    await Chapter.updateOne({ key }, { $set: fields, $setOnInsert: { totalLectures } },
      { upsert: true, setDefaultsOnInsert: true });
  }
  return SYLLABUS.length;
}

/** Create the two accounts from env vars, or update their password/name if changed. */
export async function ensureAccounts() {
  const results = [];
  for (const role of ['student', 'viewer']) {
    const acc = config.accounts[role];
    if (!acc) {
      results.push(`${role}: skipped (set ${role.toUpperCase()}_EMAIL and ${role.toUpperCase()}_PASSWORD)`);
      continue;
    }
    const existing = await User.findOne({ email: acc.email });
    if (!existing) {
      await User.create({
        name: acc.name,
        email: acc.email,
        role,
        passwordHash: await bcrypt.hash(acc.password, 10),
      });
      results.push(`${role}: created ${acc.email}`);
      continue;
    }
    let changed = false;
    if (!(await bcrypt.compare(acc.password, existing.passwordHash))) {
      existing.passwordHash = await bcrypt.hash(acc.password, 10);
      changed = true;
    }
    if (existing.name !== acc.name || existing.role !== role) {
      existing.name = acc.name;
      existing.role = role;
      changed = true;
    }
    if (changed) await existing.save();
    results.push(`${role}: ${changed ? 'updated' : 'ok'} ${acc.email}`);
  }
  return results;
}

export async function bootstrap() {
  const n = await syncSyllabus();
  const accounts = await ensureAccounts();
  await getSettings();
  console.log(`Syllabus synced (${n} chapters)`);
  for (const line of accounts) console.log(`Account ${line}`);
}
