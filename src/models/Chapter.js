import mongoose from 'mongoose';

export const STAGES = ['classNotes', 'sheet', 'pyq', 'shortNotes', 'pyqMain', 'pyqAdvanced'];
export const STAGE_STATUS = ['todo', 'doing', 'done'];

const lectureSchema = new mongoose.Schema(
  {
    no: { type: Number, required: true },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
    doneOn: { type: String, default: null }, // 'YYYY-MM-DD' the day it was logged
    note: { type: String, default: '' },
  },
  { _id: false },
);

const stageSchema = new mongoose.Schema(
  {
    status: { type: String, enum: STAGE_STATUS, default: 'todo' },
    // Optional question counts (useful for sheet / PYQ).
    doneCount: { type: Number, default: 0, min: 0 },
    totalCount: { type: Number, default: 0, min: 0 },
    updatedAt: { type: Date, default: null },
  },
  { _id: false },
);

const chapterSchema = new mongoose.Schema(
  {
    // Syllabus fields (synced from src/data/syllabus.js)
    key: { type: String, required: true, unique: true },
    classLevel: { type: Number, required: true },
    subject: { type: String, enum: ['physics', 'chemistry', 'maths'], required: true },
    branch: { type: String, default: '' },
    name: { type: String, required: true },
    order: { type: Number, required: true },
    totalLectures: { type: Number, required: true, min: 1 },

    // Progress fields
    // Work may have started before the first lecture was logged.
    started: { type: Boolean, default: false },
    lectures: { type: [lectureSchema], default: [] },
    manualPractice: { type: Boolean, default: false },
    stages: {
      pyqMain: { type: stageSchema, default: () => ({}) },
      pyqAdvanced: { type: stageSchema, default: () => ({}) },
      classNotes: { type: stageSchema, default: () => ({}) },
      sheet: { type: stageSchema, default: () => ({}) },
      pyq: { type: stageSchema, default: () => ({}) },
      shortNotes: { type: stageSchema, default: () => ({}) },
    },
    note: { type: String, default: '' },
  },
  { timestamps: true, optimisticConcurrency: true },
);

chapterSchema.index({ subject: 1, classLevel: 1, order: 1 });

export const Chapter = mongoose.model('Chapter', chapterSchema);
