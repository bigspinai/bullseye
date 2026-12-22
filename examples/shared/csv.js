// Turns jsPsych rows into one CSV, in long format: one line per gaze sample,
// with the trial's own columns repeated. Trials without gaze get one line.

const GAZE = ['bullseye_data', 'saccade_data'];
const TARGETS = ['bullseye_targets', 'saccade_targets'];
const BOX = ['left', 'top', 'width', 'height'];

/** Short column names for regions: `{ photo: '#photo' }` gives `photo_left`, ... */
function regionNames(regions = {}) {
  const bySelector = new Map(Object.entries(regions).map(([name, selector]) => [selector, name]));
  return selector => bySelector.get(selector) ?? selector.replace(/\W+/g, '_').replace(/^_|_$/g, '');
}

function cell(value) {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * @param {object[]} rows jsPsych rows, e.g. `jsPsych.data.get().values()`
 * @param {{ regions?: Record<string, string> }} [options] the SETTINGS.regions map, for column names
 * @returns {string} CSV text with a header line
 */
export function toCsv(rows, { regions } = {}) {
  const name = regionNames(regions);
  const lines = [];
  for (const row of rows) {
    const base = {};
    for (const [key, value] of Object.entries(row)) {
      if (GAZE.includes(key)) continue;
      if (TARGETS.includes(key)) {
        for (const [selector, box] of Object.entries(value ?? {})) {
          for (const side of BOX) base[`${name(selector)}_${side}`] = box[side];
        }
      } else base[key] = value;
    }
    const samples = GAZE.map(key => row[key]).find(Array.isArray) ?? [];
    if (!samples.length) lines.push(base);
    samples.forEach((point, index) => lines.push({ ...base, gaze_sample: index, gaze_x: point.x, gaze_y: point.y, gaze_t: point.t }));
  }
  const columns = [...new Set(lines.flatMap(Object.keys))];
  return [columns.map(cell).join(','), ...lines.map(line => columns.map(c => cell(line[c])).join(','))].join('\r\n') + '\r\n';
}

/** Saves the CSV with the browser's own download. Nothing is uploaded. */
export function downloadCsv(rows, filename, options) {
  const url = URL.createObjectURL(new Blob([toCsv(rows, options)], { type: 'text/csv' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
