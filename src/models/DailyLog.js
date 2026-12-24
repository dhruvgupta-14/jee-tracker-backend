import mongoose from 'mongoose';
import { SUBJECTS } from '../data/syllabus.js';

export const SESSION_TYPES = ['lecture', 'practice', 'revision', 'test', 'other'];
export const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const SLEEP_TYPES = ['night', 'nap'];

const sleepSchema = new mongoose.Schema({
  type: { type: String, required: true, enum: SLEEP_TYPES },
  start: { type: String, required: true, match: CLOCK_TIME },
  end: { type: String, required: true, match: CLOCK_TIME },
});

const sessionSchema = new mongoose.Schema({
  start: { type: String, required: true, match: CLOCK_TIME },
  end: { type: String, required: true, match: CLOCK_TIME },
  subject: { type: String, required: true, enum: SUBJECTS },
  topic: { type: String, required: true, trim: true, maxlength: 160 },
  type: { type: String, required: true, enum: SESSION_TYPES },
});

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
    // A draft shares the day's version with completed sessions, but never contributes minutes.
    activeSession: new mongoose.Schema({
      start: { type: String, required: true, match: CLOCK_TIME },
      startSecond: { type: Number, default: 0, min: 0, max: 59 },
    }),
    sessions: { type: [sessionSchema], default: [] },
    sleep: { type: [sleepSchema], default: [] }, // Stored on the wake-up date.
    lectures: { type: [lectureEntrySchema], default: [] },
    practice: { type: [practiceSchema], default: [] },
    dayNote: { type: String, default: '' },
  },
  { timestamps: true, optimisticConcurrency: true },
);

export const DailyLog = mongoose.model('DailyLog', dailyLogSchema);
