import mongoose from 'mongoose';
import { config } from './config.js';
import { createApp } from './app.js';
import { bootstrap } from './lib/bootstrap.js';

async function main() {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 15000 });
  console.log('MongoDB connected');
  await bootstrap();

  const app = createApp();
  app.listen(config.port, () => {
    console.log(`API listening on port ${config.port}`);
    console.log(`Allowed frontend origins: ${config.corsOrigins.join(', ')}`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err.message);
  process.exit(1);
});
