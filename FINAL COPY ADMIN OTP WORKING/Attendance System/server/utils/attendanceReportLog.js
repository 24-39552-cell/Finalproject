const ACTION_DESCRIPTIONS = {
  'Exported Excel': 'Exported attendance Excel',
  'Generated Report': 'Generated attendance report',
  'Copied Excel Data': 'Copied attendance data for Excel',
};

function buildAttendanceReportDescription(action) {
  const description = ACTION_DESCRIPTIONS[action];
  if (!description) throw new RangeError('Unsupported attendance report activity action.');
  return description;
}

module.exports = { buildAttendanceReportDescription };
