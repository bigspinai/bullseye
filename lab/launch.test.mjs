import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { suggestedDiagonal, seal, unseal } from './launch.mjs';
import { assetRoot } from '../dist/inference/assets.js';

const viewer = 'https://files.example.org';
const site = 'https://lab.example.org/';
const secret = randomBytes(32).toString('base64url');

test('mobile sizes are editable starting points, not a physical measurement', () => {
  assert.equal(suggestedDiagonal(931, 755, true), 8);
  assert.equal(suggestedDiagonal(755, 931, true), 8);
  assert.equal(suggestedDiagonal(390, 893, true), 6.5);
  assert.equal(suggestedDiagonal(931, 755, false), 14);
});

test('a separately hosted model requires an exact, explicit HTTPS origin on both ends', () => {
  assert.equal(assetRoot(viewer + '/model/', site, viewer), viewer + '/model/');
  for (const [url, pin] of [
    [viewer + '/model/', undefined], [viewer + '/model/', '*'], [viewer + '.other.test/model/', viewer],
    ['https://files.example.org@evil.example/model/', viewer], ['https://a@files.example.org/model/', viewer],
    ['http://files.example.org/model/', 'http://files.example.org'], [viewer + '/model/?key=x', viewer],
    ['https://files.example.org:1443/model/', viewer], ['https://files.example.org/model/', viewer + '/'],
  ]) assert.throws(() => assetRoot(url, site, pin));
});

test('phone launch does not put the viewer path in clear text; reject substitution, wrong key or host', async () => {
  const path = '/b/private-viewer-token/live/model/';
  const ticket = await seal(path, secret);
  assert.doesNotMatch(ticket, /private-viewer-token/);
  assert.notEqual(ticket, await seal(path, secret));
  assert.equal(await unseal(ticket, secret, viewer), viewer + path);
  await assert.rejects(unseal((ticket[0] === 'a' ? 'b' : 'a') + ticket.slice(1), secret, viewer));
  await assert.rejects(unseal(ticket, randomBytes(32).toString('base64url'), viewer));
  for (const bad of ['//other.example/model/', '/bad/', '/model/?x=1', '/model/#x', 'https://u:p@files.example.org/model/']) {
    await assert.rejects(unseal(await seal(bad, secret), secret, viewer));
  }
});
