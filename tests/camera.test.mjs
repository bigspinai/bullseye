import assert from 'node:assert/strict';
import test from 'node:test';
const { acquireCamera } = await import(new URL('./capture/camera.js', import.meta.resolve('@bigspinai/bullseye')));
import { defaultPrivacy } from '@bigspinai/bullseye';

function streamFixture({ readyState = 'live' } = {}) {
  const track = {
    readyState,
    stops: 0,
    stop() {
      this.stops++;
    },
  };
  return { track, stream: { getVideoTracks: () => [track], getTracks: () => [track] } };
}
const owned = { ownership: 'sdk' };

test('default policy keeps frames transient, disallows telemetry, persistence and replay', () => {
  assert.deepEqual(defaultPrivacy, {
    assets: 'same-origin',
    inference: 'on-device',
    cameraFrames: 'memory-only',
    telemetry: 'off',
    profiles: 'off',
    replay: 'off',
  });
  assert(Object.isFrozen(defaultPrivacy));
});

test('SDK requests only video and releases every owned track once', async () => {
  const controller = new AbortController();
  const { stream, track } = streamFixture();
  const other = streamFixture().track;
  stream.getTracks = () => [track, other];
  const constraints = { facingMode: 'user' };
  const lease = await acquireCamera(
    { ...owned, constraints },
    async (request) => {
      assert.deepEqual(request, { video: constraints, audio: false });
      return stream;
    },
    controller.signal,
  );
  assert.equal(lease.video, track);
  lease.release();
  lease.release();
  controller.abort();
  assert.equal(track.stops, 1);
  assert.equal(other.stops, 1);
});

test('camera release stops the granted tracks, not later additions to the stream', async () => {
  const original = streamFixture();
  const added = streamFixture();
  const lease = await acquireCamera(owned, async () => original.stream, new AbortController().signal);
  original.stream.getTracks = () => [added.track];
  lease.release();
  assert.equal(original.track.stops, 1);
  assert.equal(added.track.stops, 0);
});

test('changing the request during a permission prompt cannot reassign a camera lease', async () => {
  const requested = streamFixture();
  const borrowed = streamFixture();
  const options = { ownership: 'sdk' };
  const grant = Promise.withResolvers();
  const pending = acquireCamera(options, () => grant.promise, new AbortController().signal);
  Object.assign(options, { ownership: 'host', stream: borrowed.stream });
  grant.resolve(requested.stream);
  const lease = await pending;
  assert.equal(lease.ownership, 'sdk');
  assert.equal(lease.video, requested.track);
  lease.release();
  assert.equal(requested.track.stops, 1);
  assert.equal(borrowed.track.stops, 0);
});

test('borrowed streams are not reacquired or stopped, even on abort', async () => {
  const controller = new AbortController();
  const { stream, track } = streamFixture();
  const lease = await acquireCamera(
    { ownership: 'host', stream },
    () => assert.fail('unexpected prompt'),
    controller.signal,
  );
  controller.abort();
  lease.release();
  assert.equal(lease.ownership, 'host');
  assert.equal(track.stops, 0);
});

test('abort before acquisition skips the permission prompt', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    acquireCamera(owned, () => assert.fail('unexpected prompt'), controller.signal),
    { name: 'AbortError' },
  );
});

test('abort after acquisition releases the active camera', async () => {
  const { stream, track } = streamFixture();
  const controller = new AbortController();
  const lease = await acquireCamera(owned, async () => stream, controller.signal);
  controller.abort();
  assert.equal(track.stops, 1);
  lease.release();
  assert.equal(track.stops, 1);
});

test(
  'abort during a pending prompt rejects immediately and releases a late grant',
  { timeout: 1000 },
  async () => {
    const { stream, track } = streamFixture();
    const controller = new AbortController();
    const grant = Promise.withResolvers();
    const pending = acquireCamera(owned, () => grant.promise, controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    grant.resolve(stream);
    await grant.promise;
    assert.equal(track.stops, 1);
  },
);

test('an unusable camera is rejected and released only if owned', async () => {
  const { stream, track } = streamFixture({ readyState: 'ended' });
  const { signal } = new AbortController();
  await assert.rejects(
    acquireCamera({ ownership: 'host', stream }, async () => stream, signal),
    { name: 'NotFoundError' },
  );
  assert.equal(track.stops, 0);
  await assert.rejects(
    acquireCamera(owned, async () => stream, signal),
    { name: 'NotFoundError' },
  );
  assert.equal(track.stops, 1);
});

test('a malformed ownership option cannot accidentally trigger a camera prompt', async () => {
  const { stream } = streamFixture();
  for (const input of [
    {},
    { ...owned, stream },
    { ownership: 'host' },
    { ownership: 'host', constraints: {}, stream },
  ]) {
    await assert.rejects(
      acquireCamera(input, () => assert.fail('unexpected prompt'), new AbortController().signal),
      TypeError,
    );
  }
});

test('permission refusal is preserved, not replaced with a simulator', async () => {
  const denied = new DOMException('Denied', 'NotAllowedError');
  await assert.rejects(
    acquireCamera(
      owned,
      async () => {
        throw denied;
      },
      new AbortController().signal,
    ),
    (e) => e === denied,
  );
});
