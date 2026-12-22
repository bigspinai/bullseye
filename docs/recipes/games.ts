import { playTargets, type CalibrationGame, type TargetScene } from '@bigspinai/bullseye';

/** Bring a renderer, not a tracker. The shared runner owns observation timing,
 * missing-signal handling and target admission. The renderer owns cleanup. */
export function stationaryGame(render: (root: HTMLElement) => TargetScene & { dispose(): void }): CalibrationGame {
  return {
    id: 'custom-stationary', version: '1', requirements: { feedback: 'none', headPose: false },
    async run(context) {
      const scene = render(context.mount);
      try { return await playTargets(context, scene); }
      finally { scene.dispose(); }
    },
  };
}
