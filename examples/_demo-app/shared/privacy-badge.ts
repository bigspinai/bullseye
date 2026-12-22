// The badge that stays on screen for as long as a camera or simulator is running.
// Wording follows the study examples: "Stop camera", and "Nothing was saved or sent."
import { h } from './dom';
import type { Session } from './session';

export function mountPrivacyBadge(session: Session): void {
  const label = h('span');
  // The simulator's controls stay on screen: nobody guesses that Shift moves the head.
  const keys = h('span', { class: 'keys' }, 'Mouse: eyes · B: blink · Space: eyes shut · Shift + mouse: head · Shift + scroll: lean');
  const dot = h('span', { class: 'dot' });
  const button = h('button', { class: 'btn small', type: 'button' });
  const badge = h('div', { class: 'badge', role: 'status' }, dot, h('span', { class: 'badge-text' }, label, keys), button);
  badge.hidden = true;
  document.body.append(badge);

  button.addEventListener('click', () => {
    if (session.running) session.end();
    else session.clear();
  });

  const render = () => {
    const tracker = session.tracker;
    badge.hidden = !tracker || tracker.state() === 'idle';
    if (!tracker) return;
    const ended = tracker.state() === 'ended';
    const camera = tracker.kind === 'camera';
    badge.className = `badge${ended ? ' off' : camera ? '' : ' sim'}`;
    label.textContent = ended
      ? tracker.endedBecause() ?? (camera ? 'The camera is off. Nothing was saved or sent.' : 'Stopped.')
      : tracker.state() === 'starting' && camera ? 'Starting the tracker' : tracker.label;
    keys.hidden = camera || ended;
    button.textContent = ended ? 'Dismiss' : camera ? 'Stop camera' : 'Stop';
  };
  session.changed.on(render);
  render();
}
