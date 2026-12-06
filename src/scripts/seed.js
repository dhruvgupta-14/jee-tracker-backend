// Manually sync the syllabus and accounts (the server also does this on every start).
import mongoose from 'mongoose';
import { config } from '../config.js';
import { bootstrap } from '../lib/bootstrap.js';

await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 15000 });
await bootstrap();
await mongoose.disconnect();
console.log('Done.');
