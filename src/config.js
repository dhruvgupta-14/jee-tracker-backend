import dotenv from 'dotenv';

dotenv.config({ quiet: true });

// Accept MONGODB_URL as an alias.
if (!process.env.MONGODB_URI && process.env.MONGODB_URL) process.env.MONGODB_URI = process.env.MONGODB_URL;

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required environment variable: ${name}. See .env.example`);
    process.exit(1);
  }
  return value;
}

function account(prefix, fallbackName) {
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email || !password) return null;
  return {
    name: process.env[`${prefix}_NAME`] || fallbackName,
    email: email.trim().toLowerCase(),
    password,
  };
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  mongoUri: required('MONGODB_URI'),
  jwtSecret: required('JWT_SECRET'),
  // Comma-separated list of frontend origins allowed to call the API.
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
  // "Today" is decided in this timezone for everyone, wherever they are.
  timezone: process.env.TIMEZONE || 'Asia/Kolkata',
  accounts: {
    student: account('STUDENT', 'Student'),
    viewer: account('VIEWER', 'Viewer'),
  },
};
