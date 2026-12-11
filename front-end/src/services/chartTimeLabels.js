const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;
const TIME_ZONE = 'Asia/Manila';
const SECOND_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const MINUTE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  month: 'short',
  day: '2-digit',
});

export function formatChartTimeLabel(timestamp, rangeDurationMs) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  if (rangeDurationMs <= ONE_HOUR_MS) return SECOND_FORMATTER.format(date);
  if (rangeDurationMs <= ONE_DAY_MS) return MINUTE_FORMATTER.format(date);
  return DATE_FORMATTER.format(date);
}

export function createChartTimeAxis(points, getX, plotWidth) {
  if (!points.length) return { labels: [], indexes: new Set() };
  const duration = points.length > 1
    ? points[points.length - 1].time - points[0].time
    : 0;
  const labels = points.map((point) => formatChartTimeLabel(point.time, duration));
  const labelLimit = Math.min(5, points.length, Math.max(1, Math.floor(plotWidth / 70) + 1));
  const candidates = labelLimit === 1
    ? [points.length - 1]
    : Array.from({ length: labelLimit }, (_, index) => (
      Math.round(index * (points.length - 1) / (labelLimit - 1))
    ));
  const placed = [];
  for (const index of candidates) {
    const width = labels[index].length * 5.2;
    const x = getX(points[index], index);
    const left = index === 0 ? x : index === points.length - 1 ? x - width : x - width / 2;
    const right = index === 0 ? x + width : index === points.length - 1 ? x : x + width / 2;
    if (placed.every((label) => right + 6 <= label.left || left >= label.right + 6)) {
      placed.push({ index, left, right });
    } else if (index === points.length - 1 && placed.length > 1) {
      placed.pop();
      if (placed.every((label) => right + 6 <= label.left || left >= label.right + 6)) {
        placed.push({ index, left, right });
      }
    }
  }
  return { labels, indexes: new Set(placed.map((label) => label.index)) };
}
