import mongoose from 'mongoose';

const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true },
    guidance: { type: String, default: '', maxlength: 500 },
    targetMinutes: { type: Number, min: 0, max: 1440, default: 0 },
    lecturesPerSubject: { type: Number, default: 1, min: 0, max: 10 },
    practiceSessions: { type: Number, default: 3, min: 1, max: 6 },
    // Weights for chapter completion %. They don't need to add up to 100.
    weights: {
      lectures: { type: Number, default: 40, min: 0 },
      classNotes: { type: Number, default: 10, min: 0 },
      sheet: { type: Number, default: 20, min: 0 },
      pyq: { type: Number, default: 20, min: 0 },
      shortNotes: { type: Number, default: 10, min: 0 },
    },
    targetDate: { type: String, default: '2027-06-30' }, // finish Class 11 by
    restDay: { type: Number, default: null, min: 0, max: 6 }, // 0 = Sunday; null = no rest day
  },
  { timestamps: true },
);

export const Settings = mongoose.model('Settings', settingsSchema);

export async function getSettings() {
  const doc = await Settings.findOneAndUpdate(
    { key: 'main' },
    { $setOnInsert: { key: 'main' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
  return doc;
}
