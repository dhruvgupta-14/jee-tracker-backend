import { config } from '../config.js';

// All dates are plain 'YYYY-MM-DD' strings in the app timezone.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateStr(s) {
  return typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s;
}

export function todayStr(tz = config.timezone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function clockTime() {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(new Date());
}

export function addDays(s, n) {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Number of days from a to b (b - a). */
export function diffDays(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** 0 = Sunday ... 6 = Saturday */
export function weekday(s) {
  return new Date(`${s}T00:00:00Z`).getUTCDay();
}
