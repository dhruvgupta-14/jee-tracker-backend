import mongoose from 'mongoose';

const commentSchema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, required: true },
    authorRole: { type: String, required: true },
    // What the comment is about: a day ('YYYY-MM-DD'), a chapter (id), or general.
    targetType: { type: String, enum: ['day', 'chapter', 'general'], required: true },
    targetId: { type: String, default: '' },
    text: { type: String, required: true, maxlength: 2000 },
  },
  { timestamps: true },
);

commentSchema.index({ targetType: 1, targetId: 1, createdAt: 1 });

export const Comment = mongoose.model('Comment', commentSchema);
