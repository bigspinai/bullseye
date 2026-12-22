# BullsEye Lab

## Run locally

Follow [installation and hosting](assets.md) to start Lab. Open the printed loopback URL in a separate browser tab on that machine. Installation, imports and opening the page do not ask for camera access. A sandboxed viewer cannot run the camera page.

## Laptop check

1. Use the top-center camera, full screen and 100% page zoom. Confirm the diagonal of the **whole** display. The 14-inch starting value is an estimate. Use even light and keep the browser and display still.
2. Leave **Auto** selected for an [on-device speed check](adaptive.md). Choose **Live** if the task needs current gaze. CPU · WASM is the baseline. WebGPU accelerates only the first network and requires 16-bit shaders. An unsupported explicit request fails.
3. Choose **Start camera** and grant video access. The SDK verifies about 61 MiB of files before the prompt. Session details shows the mode, threads, timing sources, fallback path, busy skips and queue counts. A blank signal is not an estimate of gaze.
4. Choose **Calibrate**. Follow dots or confirm stars, then follow six new targets. [Read the report](personal.md) and compare against guessing the center. An incomplete check blocks use. Lab requires coverage but does not apply a task-specific accuracy threshold.
5. In Live mode inspect the point or optional overlay. In Deferred mode choose **Collect 5 seconds** to see past positions after processing. Blink and turn away: the tracker should show loss, not invented positions.
6. Choose **Stop camera** or press Escape. Hiding the tab also ends the session. Check that the camera indicator turns off. A stream borrowed by a host stays with its owner.

## Direction without calibration

In Live mode, before fitting, choose **Check direction**. The marker is hidden during the check. The [schedule](../lab/probe.mjs) uses 16 pairs of targets in both directions on both axes. Wide separations are 34% of viewport width or 47% of height; near separations are 8%. Each target lasts at least 900 ms. The first 400 ms are excluded by design, not a measured reaction time.

For each target the scorer uses median x and y. Correct means the change had the expected sign; a tie is not correct. Missing pairs stay in the scheduled denominator. Position errors use the measured targets only. The check stops the camera at the end. A downloaded summary contains technical metadata and aggregate measurements, not video or raw gaze. Keep it private.

## Phones and foldables

Select the display before starting. Rotate or fold only between runs. Initial diagonal suggestions (8 inches for a squarer display, 6.5 for a narrower one) are not measurements. The selfie camera is a preference, not a guarantee. The **Center motion view** button offsets the live map only, never the overlay or a score. An off-center camera can invalidate the physical mapping. Physical phone accuracy has not been established.

## Evidence

The [controlled suites](release.md#controlled-browser-checks) use synthetic media. They exercise behavior, not a person's ability to fixate. See [numerical and timing evidence](inference.md) and [deferred-mode checks](adaptive.md#verification). Real hardware and populations need their own validation. Browser timestamps measure delivery delay, not sensor-to-photon lag.
