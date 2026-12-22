import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPrivacy } from '@bigspinai/bullseye';
import { preflight } from './config.ts';
import { bindModel } from './backend.ts';

function fixture() {
  const identity = { id: 'eyes', version: '1', format: 'ray', manifestSha256: 'a'.repeat(64) };
  const pipelines = [
    {
      processing: 'live',
      filter: 'raw',
      method: 'hierbayes',
      accelerator: 'wasm',
      personalization: 'none',
      headPose: true,
      startup: 'position',
      replay: false,
    },
  ];
  const calls = [];
  const provider = {
    identity,
    async load() {
      calls.push('load');
      return {
        dispose: async () => {
          calls.push('dispose engine');
        },
      };
    },
  };
  const adapter = {
    id: 'fixture',
    version: '1',
    modelFormat: 'ray',
    source: 'camera',
    pipelinesFor: () => pipelines,
    async open(model, context) {
      calls.push('open');
      const engine = await model.load(context);
      return { model, context, dispose: () => engine.dispose() };
    },
  };
  const binding = bindModel(adapter, provider);
  const plan = preflight(binding, { feedback: 'position', headPose: true }, { source: 'camera' });
  assert(plan.ok);
  const env = {
    source: 'camera',
    signal: new AbortController().signal,
    privacy: defaultPrivacy,
    pipeline: plan.pipeline,
  };
  return { binding, env, pipelines, provider, adapter, calls };
}

test('changing a retained pipeline cannot silently enable personalization or inject another pipeline', async () => {
  const { binding, env, pipelines } = fixture();
  const original = pipelines[0];
  original.personalization = 'lora';
  pipelines.push({ ...original, replay: true });
  assert.equal(binding.pipelines.length, 1);
  assert.equal(env.pipeline.personalization, 'none');
  assert.throws(() => {
    env.pipeline.personalization = 'lora';
  }, TypeError);
  assert.throws(() => binding.pipelines.push(original), TypeError);
  await assert.rejects(binding.open({ ...env, pipeline: original }), /pipeline/);
  const opening = binding.open(env);
  env.pipeline = original;
  const session = await opening;
  assert.equal(session.context.pipeline.personalization, 'none');
  assert.equal(session.model.identity, binding.model);
  assert(Object.isFrozen(session.model.identity));
  assert(Object.isFrozen(binding));
  await session.dispose();
});

test('a shared adapter entry cannot be used to open another binding', async () => {
  const { adapter, provider, env } = fixture();
  const second = bindModel(adapter, provider);
  await assert.rejects(second.open(env), /pipeline/);
});

test('privacy and viewport aliases cannot change the settings while opening', async () => {
  const { binding, env } = fixture();
  const privacy = { ...defaultPrivacy, assets: { allowedOrigins: ['https://example.org'] } };
  const viewport = { geometryId: 'original', display: { widthMm: 300 } };
  const opening = binding.open({ ...env, privacy, viewport });
  privacy.replay = 'session-memory';
  privacy.assets.allowedOrigins.push('https://other.example.org');
  viewport.display.widthMm = 900;
  const session = await opening;
  assert.equal(session.context.privacy.replay, 'off');
  assert.equal(session.context.privacy.assets.allowedOrigins.length, 1);
  assert.equal(session.context.viewport.display.widthMm, 300);
  assert.equal(session.context.signal, env.signal);
  await session.dispose();
});

test('a changed backend cannot reuse a previous binding', async () => {
  const { binding, adapter, env, calls } = fixture();
  adapter.source = 'simulator';
  await assert.rejects(binding.open(env), /Backend identity changed/);
  assert.deepEqual(calls, []);
});

test('replacing or mutating an identity rejects the open before loading', async () => {
  for (const change of [
    { id: 'other' },
    { version: '2' },
    { format: 'other' },
    { manifestSha256: 'b'.repeat(64) },
  ]) {
    for (const replace of [false, true]) {
      const { binding, provider, env, calls } = fixture();
      const expected = { ...provider.identity };
      if (replace) provider.identity = { ...expected, ...change };
      else Object.assign(provider.identity, change);
      assert.deepEqual(binding.model, expected);
      await assert.rejects(binding.open(env), /identity changed/);
      assert.deepEqual(calls, []);
    }
  }
});

test('identity drift during asynchronous loading disposes the engine instead of handing it off', async () => {
  const { binding, provider, env, calls } = fixture();
  const opening = binding.open(env);
  provider.identity.version = '2';
  await assert.rejects(opening, /identity changed/);
  assert.deepEqual(calls, ['open', 'load', 'dispose engine']);
});
