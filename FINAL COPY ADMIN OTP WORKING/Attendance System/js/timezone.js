(function (global) {
  'use strict';

  var TIME_ZONE = 'Asia/Manila';
  var dateFormatter = new Intl.DateTimeFormat('en-PH', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  var timeFormatter = new Intl.DateTimeFormat('en-PH', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });

  function toDate(value) {
    if (typeof value === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) value += 'T00:00:00+08:00';
      else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)) {
        value = value.replace(' ', 'T') + '+08:00';
      }
    }
    var date = value instanceof Date ? value : new Date(value === undefined ? Date.now() : value);
    if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid date/time value.');
    return date;
  }

  function partsMap(formatter, date) {
    return formatter.formatToParts(date).reduce(function (result, part) {
      if (part.type !== 'literal') result[part.type] = part.value;
      return result;
    }, {});
  }

  function parseDateString(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    var parts = value.split('-').map(Number);
    var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (date.getUTCFullYear() !== parts[0] || date.getUTCMonth() !== parts[1] - 1 ||
        date.getUTCDate() !== parts[2]) return null;
    return { year: parts[0], month: parts[1], day: parts[2] };
  }

  function getPhilippineDate(value) {
    var parts = partsMap(dateFormatter, toDate(value));
    return parts.year + '-' + parts.month + '-' + parts.day;
  }

  function getPhilippineTime(value) {
    var parts = partsMap(timeFormatter, toDate(value));
    return parts.hour + ':' + parts.minute + ':' + parts.second;
  }

  function formatPHT(value, options) {
    var settings = Object.assign({}, options || {}, { timeZone: TIME_ZONE });
    return new Intl.DateTimeFormat('en-PH', settings).format(toDate(value));
  }

  function formatDatePHT(value, options) {
    var parts = parseDateString(value);
    if (!parts) throw new RangeError('Date must be a valid YYYY-MM-DD value.');
    var noonUtc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
    return formatPHT(noonUtc, Object.assign({
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }, options || {}));
  }

  function addDays(dateString, amount) {
    var parts = parseDateString(dateString);
    if (!parts || !Number.isInteger(amount)) throw new RangeError('A valid date and integer day offset are required.');
    var date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + amount));
    return date.getUTCFullYear() + '-' +
      ('0' + (date.getUTCMonth() + 1)).slice(-2) + '-' +
      ('0' + date.getUTCDate()).slice(-2);
  }

  function getWeekday(dateString) {
    var parts = parseDateString(dateString);
    if (!parts) throw new RangeError('Date must be a valid YYYY-MM-DD value.');
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  }

  function isScheduledOnDate(scheduleDays, dateString) {
    var days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    var shortDays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    var value = String(scheduleDays || 'Monday - Friday').toLowerCase();
    var weekday = getWeekday(dateString);
    if (/\ball\b/.test(value)) return true;
    if (!String(scheduleDays || '').trim()) return weekday >= 1 && weekday <= 5;
    var dayPattern = days.map(function (day, index) {
      return '(?:' + day + '|' + shortDays[index] + ')';
    }).join('|');
    var range = new RegExp('(' + dayPattern + ')\\s*(?:-|–|to)\\s*(' + dayPattern + ')', 'i').exec(value);
    if (range) {
      var start = -1;
      var end = -1;
      days.forEach(function (day, index) {
        var regex = new RegExp('^(?:' + day + '|' + shortDays[index] + ')$', 'i');
        if (regex.test(range[1])) start = index;
        if (regex.test(range[2])) end = index;
      });
      var current = start;
      for (var count = 0; count < days.length; count++) {
        if (current === weekday) return true;
        if (current === end) return false;
        current = (current + 1) % days.length;
      }
      return false;
    }
    return days.some(function (day, index) {
      return new RegExp('\\b(?:' + day + '|' + shortDays[index] + ')\\b', 'i').test(value) && weekday === index;
    });
  }

  global.PHT = Object.freeze({
    timeZone: TIME_ZONE,
    getPhilippineDate: getPhilippineDate,
    getPhilippineTime: getPhilippineTime,
    formatPHT: formatPHT,
    formatDatePHT: formatDatePHT,
    parseDateString: parseDateString,
    addDays: addDays,
    getWeekday: getWeekday,
    isScheduledOnDate: isScheduledOnDate
  });
})(window);
