// These are real upstream declarations, not a hand-written test double.
import { initJsPsych } from 'jspsych';
import { predict, type SaccadeTracker, type EmbedResult } from '@saccadejs/core';
import type { Benchmark, BenchmarkFrame } from '@bigspinai/bullseye/benchmark';
import { compareSubsets } from '../docs/recipes/benchmark.js';
import { saccadeSource } from '@bigspinai/bullseye/saccade';
import { createJsPsych, trialExtension } from '@bigspinai/bullseye/jspsych';
import { openTracker } from '@bigspinai/bullseye';

declare const saccade: SaccadeTracker;
declare const bench: Benchmark;
declare const embeddings: Map<BenchmarkFrame, EmbedResult | null>;
void compareSubsets(bench, saccade, predict, embeddings, [], []);
const source = saccadeSource(saccade);
const legacy = trialExtension(() => source, { columns: 'saccade' });
const kit = createJsPsych({ accept: result => !result.interrupted });
const js = initJsPsych({ extensions: [{ type: kit.extension }] });
void js.run([{ type: kit.setup }]);
void initJsPsych({ extensions: [{ type: legacy }] });
void openTracker();
// @ts-expect-error A raw tracker is not a calibrated trial source.
trialExtension(() => saccade);
// @ts-expect-error An acceptance rule is mandatory.
createJsPsych({});
