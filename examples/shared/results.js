import { setStage } from './bullseye.js';
import { downloadCsv } from './csv.js';

const GREEN = '#5CAD70';

/** True when setup was accepted and nobody pressed Stop: the only case with results to show. */
export function completed(rows) {
  return rows.some(row => row.bullseye_setup === 'accepted') && !rows.some(row => row.stopped_by_participant);
}

/**
 * Counts what one gaze trial recorded inside a region.
 * @returns {{ samples: number, inside: number, missing: number, seconds: number }}
 */
export function summarize(row, selector) {
  const points = row.bullseye_data ?? [];
  const box = row.bullseye_targets?.[selector];
  const inside = box ? points.filter(p => p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom).length : 0;
  return { samples: points.length, inside, missing: row.bullseye?.missing?.length ?? 0, seconds: (row.bullseye?.durationMs ?? 0) / 1000 };
}

/**
 * Redraws a stimulus with the trial's gaze points on top. Points are mapped
 * through the region's recorded box, so the figure may be smaller than the original.
 * @param {object} row a jsPsych row with bullseye_data and bullseye_targets
 * @param {string} selector the region's CSS selector, as recorded
 * @param {string | HTMLElement} stimulus HTML or an element to show under the points
 * @param {string} [caption]
 */
export function gazeFigure(row, selector, stimulus, caption) {
  const figure = document.createElement('figure');
  figure.className = 'gaze-figure';
  const frame = Object.assign(document.createElement('div'), { className: 'gaze-frame' });
  if (typeof stimulus === 'string') frame.innerHTML = stimulus;
  else frame.append(stimulus);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  frame.append(canvas);
  figure.append(frame);
  if (caption) figure.append(Object.assign(document.createElement('figcaption'), { textContent: caption }));
  const box = row.bullseye_targets?.[selector];
  if (box) frame.style.width = `min(100%, ${box.width}px)`;
  // Draw once the frame has a size on the page.
  requestAnimationFrame(() => {
    const size = frame.getBoundingClientRect();
    if (!box || !size.width) return;
    const scale = size.width / box.width;
    canvas.width = Math.round(size.width * devicePixelRatio);
    canvas.height = Math.round(size.height * devicePixelRatio);
    const ctx = canvas.getContext('2d');
    ctx.scale(devicePixelRatio, devicePixelRatio);
    // A dark ring keeps green dots visible on any stimulus colour.
    ctx.fillStyle = `${GREEN}b3`;
    ctx.strokeStyle = '#1e2521';
    ctx.lineWidth = 1.5;
    for (const point of row.bullseye_data ?? []) {
      ctx.beginPath();
      ctx.arc((point.x - box.left) * scale, (point.y - box.top) * scale, 6, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
  });
  return figure;
}

/**
 * Replaces the page with a results screen: a heading, your paragraphs and
 * figures, and a Download CSV button. Everything stays in this browser.
 * @param {object} jsPsych the instance, after `await jsPsych.run(...)`
 * @param {{ title?: string, paragraphs?: string[], figures?: HTMLElement[], filename?: string, regions?: Record<string, string> }} options
 * @returns {boolean} false, showing nothing, when the run did not complete
 */
export function showResults(jsPsych, { title = 'Your results', paragraphs = [], figures = [], filename = 'results.csv', regions } = {}) {
  document.querySelector('.example-stop')?.remove();
  const rows = jsPsych.data.get().values();
  if (!completed(rows)) return false;
  const page = Object.assign(document.createElement('div'), { className: 'example-page example-results' });
  page.append(Object.assign(document.createElement('h1'), { textContent: title }));
  for (const text of paragraphs) page.append(Object.assign(document.createElement('p'), { textContent: text }));
  page.append(...figures);
  const button = Object.assign(document.createElement('button'), { type: 'button', className: 'jspsych-btn example-primary', textContent: 'Download CSV' });
  button.addEventListener('click', () => downloadCsv(rows, filename, { regions }));
  const note = Object.assign(document.createElement('p'), { className: 'example-note',
    textContent: 'The camera is off. These results exist only in this tab; the CSV is saved by your own browser and nothing is uploaded.' });
  page.append(button, note);
  const display = jsPsych.getDisplayElement();
  display.replaceChildren(page);
  setStage('results');
  return true;
}
