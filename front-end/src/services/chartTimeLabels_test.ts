import { createChartTimeAxis, formatChartTimeLabel } from './chartTimeLabels.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('short chart ranges include seconds in Asia/Manila time', () => {
  const timestamp = Date.parse('2026-01-01T00:00:00.000Z');
  const label = formatChartTimeLabel(timestamp, 30_000);
  assert(/\d{2}:\d{2}:\d{2}/.test(label), 'short-range labels should include seconds');
  assert(label === '08:00:00', 'chart labels should use Asia/Manila time');
});

Deno.test('chart time labels are sparse and do not overlap at the measured plot width', () => {
  const points = Array.from({ length: 60 }, (_, index) => ({
    time: Date.parse('2026-01-01T00:00:00.000Z') + index * 1000,
  }));
  const plotWidth = 640;
  const getX = (_point: { time: number }, index: number) => index * plotWidth / (points.length - 1);
  const axis = createChartTimeAxis(points, getX, plotWidth);
  assert(axis.indexes.size <= 5, 'the axis should not render more than five labels');
  const placed = [...axis.indexes].sort((a, b) => a - b).map((index) => ({
    index,
    left: index === 0
      ? getX(points[index], index)
      : index === points.length - 1
        ? getX(points[index], index) - axis.labels[index].length * 5.2
        : getX(points[index], index) - axis.labels[index].length * 5.2 / 2,
    right: index === 0
      ? getX(points[index], index) + axis.labels[index].length * 5.2
      : index === points.length - 1
        ? getX(points[index], index)
        : getX(points[index], index) + axis.labels[index].length * 5.2 / 2,
  }));
  for (let index = 1; index < placed.length; index += 1) {
    assert(placed[index - 1].right + 6 <= placed[index].left, 'neighboring labels must have a clear gap');
  }
});
