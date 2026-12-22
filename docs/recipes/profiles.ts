import { openTracker, type ProfileInput, type ValidationEvidence } from '@bigspinai/bullseye';

/** Only for a person who requested local reuse on the same device. No
 * automatic storage, sharing, migration of legacy files or silent fallback. */
export async function localProfile(signal: AbortSignal, previous: ProfileInput | null,
  sameCamera: true, accept: (report: ValidationEvidence) => boolean) {
  const tracker = await openTracker({ profiles: 'local-opt-in', signal, accept });
  try {
    if (previous) tracker.restoreProfile(previous, { sameCamera });
    else if ((await tracker.calibrate()).status !== 'calibrated') return null;
    const fit = tracker.fit;
    if (!fit) return null;
    const check = await tracker.validate(fit);
    if (!check.accepted) return null;
    return tracker.exportProfile(fit);
  } finally { await tracker.dispose(); }
}
