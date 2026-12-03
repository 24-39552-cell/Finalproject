const TIME_ZONE = 'Asia/Manila';

function toInstant(value = new Date()) {
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) value += 'T00:00:00+08:00';
    else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)) {
      value = value.replace(' ', 'T') + '+08:00';
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid date/time value.');
  return date;
}

function formatParts(value) {
  const date = toInstant(value);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return parts.reduce((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
}

function getPhilippineDate(value = new Date()) {
  const parts = formatParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function getPhilippineTime(value = new Date()) {
  const parts = formatParts(value);
  return `${parts.hour}:${parts.minute}:${parts.second}`;
}

function getPhilippineDateTime(value = new Date()) {
  const parts = formatParts(value);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

function formatPHT(value, options = {}) {
  return new Intl.DateTimeFormat('en-PH', { ...options, timeZone: TIME_ZONE }).format(toInstant(value));
}

function parseDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day };
}

function isValidDate(value) {
  return parseDateString(value) !== null;
}

function addDays(dateString, amount) {
  const parts = parseDateString(dateString);
  if (!parts || !Number.isInteger(amount)) throw new RangeError('A valid date and integer day offset are required.');
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + amount));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function getWeekday(dateString) {
  const parts = parseDateString(dateString);
  if (!parts) throw new RangeError('Date must be a valid YYYY-MM-DD value.');
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

function isScheduledOnDate(scheduleDays, dateString) {
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const abbreviations = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const value = String(scheduleDays || 'Monday - Friday').toLowerCase();
  const weekday = getWeekday(dateString);
  if (/\ball\b/.test(value)) return true;
  if (!String(scheduleDays || '').trim()) return weekday >= 1 && weekday <= 5;

  const names = weekdays.map((name, index) => `(?:${name}|${abbreviations[index]})`);
  const range = new RegExp(`(${names.join('|')})\\s*(?:-|–|to)\\s*(${names.join('|')})`, 'i').exec(value);
  if (range) {
    const start = weekdays.findIndex((name, index) =>
      new RegExp(`^(?:${name}|${abbreviations[index]})$`, 'i').test(range[1]));
    const end = weekdays.findIndex((name, index) =>
      new RegExp(`^(?:${name}|${abbreviations[index]})$`, 'i').test(range[2]));
    let current = start;
    for (let count = 0; count < weekdays.length; count++) {
      if (current === weekday) return true;
      if (current === end) return false;
      current = (current + 1) % weekdays.length;
    }
    return false;
  }

  return weekdays.some((name, index) =>
    (new RegExp(`\\b(?:${name}|${abbreviations[index]})\\b`, 'i').test(value) && weekday === index));
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function getPhilippineDateTimeFromISO(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ||
      !isValidDate(value.slice(0, 10))) {
    throw new RangeError('Timestamp must be ISO-8601 with an explicit timezone.');
  }
  return getPhilippineDateTime(value);
}

function expandScheduleDays(dayStr) {
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const abbr = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const raw = String(dayStr || 'Monday - Friday').toLowerCase().trim();
  if (!raw) return new Set([1, 2, 3, 4, 5]);
  if (/\ball\b/.test(raw)) return new Set([0, 1, 2, 3, 4, 5, 6]);

  const set = new Set();
  const names = weekdays.map((n, i) => `(?:${n}|${abbr[i]})`);
  const rangeRegex = new RegExp(`(${names.join('|')})\\s*(?:-|–|to)\\s*(${names.join('|')})`, 'ig');
  let match;
  while ((match = rangeRegex.exec(raw)) !== null) {
    const start = weekdays.findIndex((n, i) => new RegExp(`^(?:${n}|${abbr[i]})$`, 'i').test(match[1]));
    const end = weekdays.findIndex((n, i) => new RegExp(`^(?:${n}|${abbr[i]})$`, 'i').test(match[2]));
    if (start >= 0 && end >= 0) {
      let cur = start;
      for (let c = 0; c < 7; c++) {
        set.add(cur);
        if (cur === end) break;
        cur = (cur + 1) % 7;
      }
    }
  }
  weekdays.forEach((n, i) => {
    if (new RegExp(`\\b(?:${n}|${abbr[i]})\\b`, 'i').test(raw)) set.add(i);
  });
  return set;
}

function haveOverlappingDays(dayA, dayB) {
  const setA = expandScheduleDays(dayA);
  const setB = expandScheduleDays(dayB);
  for (const d of setA) {
    if (setB.has(d)) return true;
  }
  return false;
}

function timeToSeconds(value) {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
}

function timesOverlap(startA, endA, startB, endB) {
  var a0 = timeToSeconds(String(startA || '').slice(0, 8));
  var a1 = timeToSeconds(String(endA || '').slice(0, 8));
  var b0 = timeToSeconds(String(startB || '').slice(0, 8));
  var b1 = timeToSeconds(String(endB || '').slice(0, 8));
  if (a0 === null || a1 === null || b0 === null || b1 === null) return false;
  return a0 < b1 && b0 < a1;
}

module.exports = {
  TIME_ZONE,
  toInstant,
  getPhilippineDate,
  getPhilippineTime,
  getPhilippineDateTime,
  formatPHT,
  parseDateString,
  isValidDate,
  addDays,
  getWeekday,
  isScheduledOnDate,
  daysInMonth,
  getPhilippineDateTimeFromISO,
  haveOverlappingDays,
  timeToSeconds,
  timesOverlap,
  expandScheduleDays,
};
