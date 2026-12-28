#!/usr/bin/env node
import { browserFiles, labFiles, materialize, runtimeFiles, serve } from './lab-files.mjs';
import { readModel, readNotices, verifyModel } from './model-files.mjs';
import { sdkVersion } from '../dist/version.js';
import { identity } from '../dist/inference/assets.js';

const [command = 'help', ...args] = process.argv.slice(2);
const usage = `BullsEye ${sdkVersion} · browser eye tracking
  bullseye lab              Open a local Lab server
  bullseye doctor           Check this SDK and its model files
  bullseye verify           Verify just the model files
  bullseye web NEW_DIR      Prepare sdk/ and model/ for your own host
  bullseye lab NEW_DIR      Prepare a static Lab
  bullseye assets NEW_DIR   Copy just the model and runtime files
  bullseye --version        Show the installed SDK version`;
try {
  const [arg, ...extra] = args;
  if (extra.length || arg?.startsWith('-')) throw new Error(usage);
  if (['help', '--help', '-h'].includes(command) && !arg) console.log(usage);
  else if (command === '--version' && !arg) console.log(sdkVersion);
  else if (command === 'verify' && !arg) await verifyModel();
  else if (command === 'doctor' && !arg) {
    const model = await identity();
    const code = await browserFiles(true);
    console.log(`SDK ${sdkVersion} · ${code.size} browser modules · ${model.id} recipe ${model.version}`);
    await verifyModel();
    console.log('Files ready. Use bullseye lab to check actual camera and browser support.');
  } else if (['assets', 'web'].includes(command) && arg) {
    const models = await readModel();
    models.set(...await readNotices());
    const content = command === 'assets' ? models : await browserFiles(true);
    if (command === 'web') {
      for (const [name, bytes] of runtimeFiles(models)) content.set(name, bytes);
      for (const [name, bytes] of models) content.set(`model/${name}`, bytes);
    }
    await materialize(content, arg);
    console.log(`Prepared ${command === 'web' ? 'sdk/ and model/' : 'model files'} in ${arg}.`);
  } else if (command === 'lab') {
    const files = await labFiles();
    if (arg) {
      const [name, text] = await readNotices();
      files.set(`model/${name}`, text);
      await materialize(files, arg);
      console.log(`Lab built in ${arg}.`);
    } else {
      const { url } = await serve(files);
      console.log(`BullsEye Lab ${sdkVersion} · local only\n${url}\nPress Ctrl+C to stop.`);
    }
  } else throw new Error(usage);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
