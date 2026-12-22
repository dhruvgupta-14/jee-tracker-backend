import mongoose from 'mongoose';

export const PRACTICE_TYPES = ['sheet', 'dpp', 'homework', 'module', 'pyq', 'revision', 'shortNotes', 'other'];

const lectureEntrySchema = new mongoose.Schema(
  {
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: 'Chapter', required: true },
    subject: { type: String, required: true },
    lectureNo: { type: Number, required: true },
    minutes: { type: Number, default: null, min: 0, max: 1440 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const practiceSchema = new mongoose.Schema(
  {
    slot: { type: Number, required: true },
    done: { type: Boolean, default: false },
    subject: { type: String, default: '' },
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: 'Chapter', default: null },
    type: { type: String, enum: PRACTICE_TYPES, default: 'sheet' },
    minutes: { type: Number, default: 0, min: 0 },
    attempted: { type: Number, default: 0, min: 0 },
    correct: { type: Number, default: 0, min: 0 },
    note: { type: String, default: '' },
    updatedAt: { type: Date, default: null },
  },
  { _id: false },
);

const dailyLogSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, unique: true }, // 'YYYY-MM-DD'
    lectures: { type: [lectureEntrySchema], default: [] },
    practice: { type: [practiceSchema], default: [] },
    dayNote: { type: String, default: '' },
  },
  { timestamps: true, optimisticConcurrency: true },
);

export const DailyLog = mongoose.model('DailyLog', dailyLogSchema);
