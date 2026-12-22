import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPrivacy } from '@bigspinai/bullseye';
import { preflight } from './config.ts';
import { bindModel } from './backend.ts';
import { defineGlintGame, glintRequirements } from './glint.ts';

// Synthetic capabilities. These are not promises about a particular model or browser.
const live = Object.freeze({
  processing: 'live',
  filter: 'causal',
  accelerator: 'wasm',
  method: 'hierbayes',
  personalization: 'none',
  headPose: true,
  startup: 'position',
  replay: true,
});
const deferred = { ...live, processing: 'deferred', filter: 'hindsight', startup: 'none' };
const dots = { feedback: 'none', headPose: false };
const model = { id: 'test', version: '1', format: 'ray-v1', manifestSha256: 'e'.repeat(64) };
const camera = { id: 'fixture', version: '1', source: 'camera', model, pipelines: [deferred, live] };
const check = (game, pipelines, extra = {}) =>
  preflight({ ...camera, pipelines }, game, { source: 'camera', ...extra });

test('Glint is explicit and lazy; the existing Labyrinth needs positions, pose and a live path', () => {
  const game = defineGlintGame('labyrinth', 'fixture', () => assert.fail('runner started during preflight'));
  assert.equal(check(game.requirements, [deferred, live]).pipeline, live);
  assert.equal(check(game.requirements, [deferred]).reason, 'needs-live');
  assert.equal(check(game.requirements, [{ ...live, headPose: false }]).reason, 'needs-pose');
  for (const startup of ['none', 'direction']) {
    assert.equal(check(game.requirements, [{ ...live, startup }]).reason, 'needs-position');
  }
  assert.equal(check(game.requirements, [deferred, live], { processing: 'deferred' }).reason, 'needs-live');
  assert.throws(() => defineGlintGame('not-a-mode', 'fixture', () => {}));
});

test('JavaScript descriptors cannot offer hindsight or an unknown filter as live feedback', () => {
  const invalid = { ...live, filter: 'hindsight' };
  for (const filter of ['hindsight', undefined, 'unknown']) {
    assert.deepEqual(check(glintRequirements.labyrinth, [{ ...live, filter }]), { ok: false, reason: 'unsupported-filter' });
  }
  assert.equal(check(dots, [{ ...live, processing: 'invalid' }]).reason, 'unsupported-processing');
  assert.equal(check(glintRequirements.labyrinth, [invalid, live]).pipeline, live);
  assert.equal(check(dots, [deferred]).pipeline, deferred);
  for (const patch of [{ accelerator: 'fake' }, { method: null }, { startup: 'unknown' }, { headPose: 'yes' }, { replay: 'yes' }]) {
    assert.equal(check(dots, [{ ...live, ...patch }, live]).pipeline, live);
  }
});

test('direction can start a relative game but is not a screen position', () => {
  const relative = { feedback: 'relative', headPose: false };
  assert.equal(check(relative, [{ ...live, startup: 'direction' }]).ok, true);
  assert.equal(check(relative, [live]).ok, true);
  assert.equal(check(relative, [{ ...live, startup: 'none' }]).reason, 'needs-direction');
  assert.equal(check(relative, [deferred]).reason, 'needs-live');
});

test('scheduled targets permit a post-fit or deferred engine', () => {
  for (const game of [dots, glintRequirements.classic]) {
    assert.equal(check(game, [deferred, live]).pipeline, deferred);
    assert.equal(check(game, [{ ...live, startup: 'none' }]).ok, true);
  }
});

test('an explicit camera request never falls back to simulation, or vice versa', () => {
  const sim = { ...camera, source: 'simulator' };
  assert.deepEqual(preflight(sim, dots, { source: 'camera' }), { ok: false, reason: 'wrong-source' });
  assert.equal(preflight(camera, dots, { source: 'simulator' }).reason, 'wrong-source');
  assert.equal(preflight(sim, dots, { source: 'simulator' }).ok, true);
});

test('preflight cannot combine flags from different pipelines or silently enable adaptation', () => {
  const personalized = { ...live, accelerator: 'webgpu', personalization: 'lora' };
  const pipelines = [personalized, live];
  assert.equal(check(dots, pipelines).pipeline, live);
  assert.equal(check(dots, pipelines, { personalization: 'lora' }).pipeline, personalized);
  assert.equal(
    check(dots, pipelines, { accelerator: 'wasm', personalization: 'lora' }).reason,
    'unsupported-personalization',
  );
  assert.equal(check(dots, [personalized]).ok, false);
  assert.equal(check(dots, [live], { method: 'ridge' }).reason, 'unsupported-method');
  assert.equal(check(dots, [live], { filter: 'hindsight' }).reason, 'unsupported-filter');
  assert.equal(check(dots, [live], { accelerator: 'webgpu' }).reason, 'unsupported-accelerator');
  assert.equal(check(dots, [live], { processing: 'deferred' }).reason, 'unsupported-processing');
  assert.equal(
    check(dots, [{ ...live, replay: false }], { replay: 'session-memory' }).reason,
    'unsupported-replay',
  );
});

test('binding selects the supplied provider without loading it or opening a camera', async () => {
  const loaded = [];
  const engine = { dispose: async () => {} };
  const provider = (identity) => ({
    identity,
    load: async () => {
      loaded.push(identity.version);
      return engine;
    },
  });
  const adapter = {
    ...camera,
    modelFormat: 'ray-v1',
    pipelinesFor: (identity) => (identity.version === '1' ? [live] : [deferred]),
    open: async (supplied, env) => {
      await supplied.load(env);
      return { dispose: engine.dispose };
    },
  };
  const a = bindModel(adapter, provider(model));
  const b = bindModel(adapter, provider({ ...model, version: '2', manifestSha256: 'a'.repeat(64) }));
  assert.throws(() => bindModel(adapter, provider({ ...model, format: 'embedding-v1' })), /expects ray-v1/);
  assert.deepEqual(loaded, []);
  assert.equal(a.model.version, '1');
  assert.deepEqual(b.pipelines[0], deferred);
  assert.notEqual(b.pipelines[0], deferred);
  const env = { source: 'camera', signal: new AbortController().signal, privacy: defaultPrivacy };
  assert.throws(() => bindModel(adapter, provider({ ...model, manifestSha256: 'wrong' })), /SHA-256/);
  await assert.rejects(b.open({ ...env, pipeline: live }), /pipeline/);
  await assert.rejects(a.open({ ...env, source: 'simulator', pipeline: live }), /source/);
  assert.deepEqual(loaded, []);
  await b.open({ ...env, pipeline: b.pipelines[0] });
  await a.open({ ...env, pipeline: a.pipelines[0] });
  assert.deepEqual(loaded, ['2', '1']);
});

test('a backend that finishes opening after abort is disposed before rejection', async () => {
  const controller = new AbortController();
  let disposals = 0;
  const adapter = {
    ...camera,
    modelFormat: model.format,
    pipelinesFor: () => [live],
    open: async () => {
      controller.abort();
      return {
        dispose: async () => {
          disposals++;
        },
      };
    },
  };
  const binding = bindModel(adapter, { identity: model, load: () => assert.fail('unused') });
  await assert.rejects(
    binding.open({
      source: 'camera',
      pipeline: binding.pipelines[0],
      signal: controller.signal,
      privacy: defaultPrivacy,
    }),
    { name: 'AbortError' },
  );
  assert.equal(disposals, 1);
});
