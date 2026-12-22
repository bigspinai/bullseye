// Asset-free regression gate. All values are synthesized here; no model files,
// eye images or production runtime assets. WASM parity is a separate check.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserSharedLoRATrainer, linearFwd } from '../integrations/dropin/kernel/lora_trainer.js';
import * as reference from '../integrations/dropin/kernel/browser_features.js';
import { wave6 } from '../dist/inference/wave6.js';
import { applyGelu, attentionRows, finishConv } from '../dist/inference/operators.js';
import * as projection from '../dist/geometry/projection.js';

function generated(seed) {
  return (length, scale = 1) => Float32Array.from({ length }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 2 ** 32 - .5) * scale;
  });
}

// Reconstruct the shape contract from the architecture, not from a private layout.
function fixture() {
  const tensors = [], lora_specs = [];
  let count = 0;
  function tensor(name, length) {
    tensors.push({ name, length, byteOffset: count * 4 }); count += length;
  }
  function matrix(name, inputs, outputs, bias = true) {
    tensor(`sac.${name}_w`, inputs * outputs);
    if (bias) tensor(`sac.${name}_b`, outputs);
    lora_specs.push({ name: `${name}_w`, in: inputs, out: outputs });
  }
  function norm(name, length = 256) {
    tensor('sac.' + name + '_w', length); tensor('sac.' + name + '_b', length);
  }
  for (const [name, channels] of [['b0_sk', 128], ['b0_c1', 1152], ['b0_c2', 2304], ['b1_c1', 2304], ['b1_c2', 2304]]) {
    matrix('stage3_' + name, channels, 256, false);
  }
  for (const i of [59, 62, 66, 72, 77]) norm('ln_' + i);
  tensor('sac.pos_emb', 72 * 256);
  for (let i = 0; i < 4; i++) {
    const p = `t${i}_`;
    norm(p + 'ln1'); norm(p + 'ln2');
    matrix(p + 'qkv', 256, 768); matrix(p + 'out', 256, 256);
    matrix(p + 'fc1', 256, 512); matrix(p + 'fc2', 512, 256);
  }
  norm('final_ln'); matrix('pool_kv', 256, 512); tensor('sac.pool_q', 256);
  matrix('pool_out', 256, 256); norm('pool_ln'); matrix('dense', 256, 128); matrix('cal_w', 128, 1);
  function head(name, outputs, inputs = 1) {
    tensor(`h_lm.${name}.weight`, inputs * outputs); tensor(`h_lm.${name}.bias`, outputs);
  }
  for (const key of ['both', 'R', 'L']) {
    head(`ln_${key}`, 128); head(`p_${key}.0`, 80, 128); head(`p_${key}.1`, 80);
  }
  head('ln_g', 56); head('gate.0', 32, 10); head('gate.2', 3, 32); head('lin_skip', 2, 184);
  head('res_mlp.0', 128, 146); head('res_mlp.1', 128); head('res_mlp.4', 64, 128); head('res_mlp.5', 64); head('head_res', 2, 64);
  return { layout: { tensors, lora_specs }, weights: generated(73)(count, .4).buffer };
}

// Independent zero-padded column expansion in row, channel, dy, dx order.
function columns(input, height, width, channels) {
  const result = new Float32Array(input.length * 9);
  let pos = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < channels; c++) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const i = y + dy, j = x + dx;
      if (i >= 0 && i < height && j >= 0 && j < width) result[pos] = input[(i * width + j) * channels + c];
      pos++;
    }
  }
  return result;
}

test('forward-only Wave 6 matches the frozen training path with deterministic synthetic tensors', () => {
  const { layout, weights } = fixture();
  const referenceModel = new BrowserSharedLoRATrainer(layout, weights);
  const serial = {
    linear(x, rows, inputs, matrix, bias, outputs, activation) {
      const out = linearFwd(x, rows, inputs, matrix, bias, outputs);
      if (activation?.kind === 'gelu') applyGelu(out);
      if (activation?.kind === 'conv') finishConv(out, activation.w, activation.b, activation.eps, activation.activate, activation.residual);
      return out;
    },
    attention: qkv => attentionRows(qkv, 0, 72),
  };
  const candidate = wave6(layout, weights, { serial, columns, dispose() {} }, serial);
  const random = generated(92), input = random(128 * 9 * 36), geometry = random(56), cues = random(7);
  const ref = referenceModel.forwardEarlyCnnTriPool(input);
  const encoded = candidate.encode(input);
  for (const key of ['eb', 'wb', 'er', 'wr', 'el', 'wl']) assert.deepEqual(encoded[key], ref[key]);
  const { py } = referenceModel.lmHeadFwdBwd(ref.eb, ref.wb, ref.er, ref.wr, ref.el, ref.wl, geometry, cues, null);
  assert.ok(py.every(Number.isFinite));
  assert.deepEqual(candidate.predict(encoded, geometry, cues), py);
  candidate.dispose();
});

test('population and fitted projection agree exactly with the frozen equations', () => {
  const screen = { width_mm: 300, height_mm: 187.5, radius_mm: 0 };
  const rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1], eye = [0, 0, 550];
  const targets = [[0, 0], [-120, 60], [120, 60], [-120, -60], [120, -60]];
  const angles = targets.map(([x, y]) => [-Math.atan2(y + 103.75, Math.hypot(x, 550)) + .04, Math.atan2(x, 550) - .08]);
  function run(api, n) {
    const fit = api.fitHierBayesCubic13Browser(screen, angles.slice(0, n), Array(n).fill(rotation), Array(n).fill(eye), targets.slice(0, n));
    return api.predictWithCov13Browser(fit, screen, angles, Array(5).fill(rotation), Array(5).fill(eye));
  }
  for (const n of [0, 5]) assert.deepEqual(run(projection, n), run(reference, n));
});
