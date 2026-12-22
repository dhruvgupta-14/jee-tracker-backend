import mongoose from 'mongoose';

export const Change = mongoose.model('Change', new mongoose.Schema({
  actor: String, role: String, method: String, path: String, label: String,
  createdAt: { type: Date, default: Date.now, index: true },
}));
