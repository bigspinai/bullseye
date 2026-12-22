# Verification and release

This package is public on npm. A passing test is not approval to release: check the distribution rights for any new code, model or third-party asset first. Source-checkout commands below use Node 22.23 or 24 and the pinned pnpm version.

## Ordinary CI

Run `corepack pnpm install --frozen-lockfile --ignore-scripts` followed by:

```sh
corepack pnpm test
corepack pnpm run test:package
corepack pnpm exec playwright-core install chromium
corepack pnpm run test:browser
```

The package test installs the actual archive, checks the bundled model against the lock, confirms a changed weight is rejected, validates its public imports, worker graph, links and CLI, and compiles the **packaged** recipes as both NodeNext and bundler consumers. The browser gate checks real rejection of corrupt assets before camera acquisition and uses a test-only, explicitly synthetic worker to exercise both recording paths in jsPsych and the setup's Try again flow. It does not run the real model or claim inference accuracy.

A second CI job runs the real model in Chromium on GitHub-hosted runners. It downloads the astronaut still (below) from scikit-image at a fixed commit, then runs `test:examples`, which opens every [runnable example](https://github.com/bigspinai/bullseye/tree/main/examples) with Chromium's fake camera looping that still, and `test:integrations`. Locally:

```sh
export BULLSEYE_ASTRONAUT=/absolute/path/to/astronaut.png
corepack pnpm run test:examples
```

## Controlled browser checks

These run the bundled model. Use compatible Chromium and the unmodified scikit-image `data/astronaut.png` sample. Its SHA-256 is checked. The suites use loopback, fake media and a public still only. Never supply participant recordings.

```sh
export BULLSEYE_CHROME=/absolute/path/to/chromium
export BULLSEYE_ASTRONAUT=/absolute/path/to/astronaut.png
corepack pnpm run test:controlled
```

`test:controlled` builds once and runs the real `test:inference`, `test:live`, `test:adaptive` and `test:integrations` checks. The integration suite also runs the [matched-frame example](recipes/benchmark.ts) on the native SDKs. It checks repeated and non-prefix fits, explicit missing rows and parity with the ordinary BullsEye worker. Set `BULLSEYE_ART` to a directory with both [illustrations](assets.md#model-files-and-failure-checks) to include Star Chart; otherwise it is reported as skipped. A missing input, failed assertion or timeout fails the command. Set `BULLSEYE_ANGLE_GL=1` for ANGLE OpenGL if necessary. The default reference is the frozen implementation in `integrations/dropin/kernel/`. These are regression and protocol checks, not human accuracy or end-to-end device certification.

A separate GitHub workflow runs on trusted pushes to `main` or dispatch from `main` **only after provisioning**. An administrator must configure an isolated, disposable Linux x64 runner with label `bullseye-verified`, a protected `bullseye-verification` environment restricted to main, the variables above on the runner, and an offline cache of the pinned dependencies. Restrict the runner group to that workflow and trusted ref, then set repository variable `BULLSEYE_CONTROLLED_ENABLED=true`. No private illustrations in GitHub-hosted CI, artifacts, caches or pull-request jobs. A disabled or skipped controlled job is **not** a pass. Until it is enabled, run the local command on a trusted machine before distribution.

## Versioning and distribution

Use semantic versioning for the SDK. Before 1.0, bump the minor version for breaking changes and patch for compatible fixes. Update `package.json`, `src/version.ts` and the [changelog](../CHANGELOG.md) together. The model recipe and calibration compatibility key have separate purposes. Never relax the compatibility key or update a locked digest just to make a comparison pass.

**To release, change the version in a pull request and merge it.** The [publish workflow](https://github.com/bigspinai/bullseye/blob/main/.github/workflows/publish.yml) tests and packs the merged commit, publishes it, then adds a `v<version>` git tag. Versions ending in `-beta.N` go to the `beta` npm tag, others to `latest`. A merge whose version already has a git tag publishes nothing. If a job fails, re-run the failed jobs.

The workflow uses npm trusted publishing, so no npm token is stored. npm trusts only `publish.yml` running in the GitHub environment `npm`. That environment accepts only `main` and has no approval step, so merging a version change to `main` publishes it automatically. Review the version bump in its pull request before merging.

After a release, confirm that `npm view @bigspinai/bullseye` shows the new version. A published version is public and cannot be replaced, so never publish anything unsuitable for release. Establish distribution rights for the code, model lineage, notices and artwork separately, review privacy, deletion, accessibility and device support, and keep rollback pins for existing studies.

A new model wave ships as a new package version: replace the files in `models/`, review the hashes in `src/inference/assets.ts`, and follow the change rules in the repository's architecture guide.
