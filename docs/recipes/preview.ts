import { openPreview, type PreviewFrame } from '@bigspinai/bullseye';

/** Call from a consented Start button. Wire Stop to controller.abort() even
 * before this promise resolves. Process estimates locally; do not log frames. */
export async function previewUntilStopped(controller: AbortController, draw: (frame: PreviewFrame) => void) {
  const preview = await openPreview({ assets: './model/', signal: controller.signal });
  try {
    preview.onFrame(draw); // draw must handle both provisional and missing readings
    const end = await preview.closed;
    if (end.error) throw end.error;
    return { model: preview.model, stats: preview.stats(), reason: end.reason };
  } finally {
    await preview.dispose();
  }
}
