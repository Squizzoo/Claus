'use strict';
// The bar chart of the Stats tab as data: which value each day has, how high its bar is and what the grid lines say. No DOM, so it can be unit tested.
// Loaded as a plain script in the settings window (window.PetStats) and with require() in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PetStats = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  // One measure at a time: counts and lengths of time never share an axis.
  const METRICS = {
    finished: { label: 'Chats finished', field: 'finished' },
    wait: { label: 'Waiting on you', field: 'waitMs', time: true },
    work: { label: 'Claude working', field: 'workMs', time: true },
  };
  const METRIC_ORDER = ['finished', 'wait', 'work'];
  const COUNT_TOPS = [4, 10, 20, 40, 60, 100, 200, 400, 1000, 2000, 4000, 10_000, 100_000]; // all even, so the middle line is a whole number
  const TIME_TOPS = [2 * MIN, 10 * MIN, 30 * MIN, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, 12 * HOUR, 24 * HOUR, 48 * HOUR, 100 * HOUR, 200 * HOUR, 1000 * HOUR];

  /** `-` for none, `40s`, `6m`, `1h 05m`. */
  function lengthText(ms) {
    const s = Math.round((ms || 0) / 1000);
    if (s <= 0) return '-';
    if (s < 60) return `${s}s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }
  const axisText = (v, time) => (!v ? '0' : !time ? String(v) : v < HOUR ? `${v / MIN}m` : `${v / HOUR}h`);

  /** '2026-12-22' as '22 Dec'. */
  function dayText(day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  function chart(days, metricId) {
    const metric = METRICS[metricId] || METRICS.finished;
    const values = days.map((d) => d[metric.field] || 0);
    const most = Math.max(0, ...values);
    const tops = metric.time ? TIME_TOPS : COUNT_TOPS;
    const top = tops.find((t) => t >= most) || most;
    return {
      label: metric.label,
      empty: most === 0,
      ticks: [top, top / 2, 0].map((v) => ({ at: (v / top) * 100, text: axisText(v, metric.time) })),
      bars: days.map((d, i) => ({
        day: d.day,
        date: dayText(d.day),
        percent: (values[i] / top) * 100,
        text: metric.time ? lengthText(values[i]) : String(values[i]),
        showDate: (days.length - 1 - i) % 7 === 0, // a date under every seventh bar, counted back from today
      })),
    };
  }

  return { METRICS, METRIC_ORDER, chart, lengthText, dayText };
});
