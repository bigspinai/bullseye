#!/usr/bin/env bash
# Run after pnpm test. Use a separate directory so a missing export can't resolve to src/.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bullseye-consumer.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT

node "${npm_execpath:?run via pnpm run test:package}" pack --pack-destination "$scratch"
# Inspect the actual archive before pnpm adds its own .bin files and links.
mkdir -p "$scratch/unpacked" "$scratch/tests"
tar -xzf "$scratch"/*.tgz --strip-components=1 -C "$scratch/unpacked"
node "$root/tools/check-package.mjs" "$scratch/unpacked"
# Never mask missing recipes by copying the developer checkout into a test.
cp -R "$scratch/unpacked/docs/recipes" "$scratch/"
diff -qr docs/recipes "$scratch/recipes"
cp tests/types.ts tests/*.test.mjs "$scratch/tests/"
cd "$scratch"
printf '%s\n' '{"name":"bullseye-install-check","type":"module","private":true}' > package.json
node "$npm_execpath" add --prefer-offline --ignore-scripts --ignore-workspace --config.minimum-release-age=4320 "$scratch"/*.tgz
node "$npm_execpath" exec bullseye --help
# A plain install must be enough: no account, download or separate model pack.
node "$npm_execpath" exec bullseye doctor
# A consumer's build script resolves these paths to copy the files.
node --input-type=module -e '
  import { readFile } from "node:fs/promises";
  import { fileURLToPath } from "node:url";
  const paths = ["worker", "calibration", "kernel/browser_features", "kernel/hindsight_tracker", "kernel/lora_trainer"].map(n => `dropin/${n}.js`)
    .concat(["cnn", "heads", "landmarker", "layout", "prior", "sgemm"].map(n => `models/${n}`), "gallery/index.html");
  for (const path of paths) await readFile(fileURLToPath(import.meta.resolve(`@bigspinai/bullseye/${path}`)));
'
node "$npm_execpath" exec bullseye web "$scratch/site"
test -s "$scratch/site/model/heads" && test -s "$scratch/site/model/ortWasm"
node "$npm_execpath" exec bullseye assets "$scratch/assets"
node "$npm_execpath" exec bullseye lab "$scratch/lab"
for copy in site/model assets lab/model; do
  cmp "$root/THIRD_PARTY_LICENSES.md" "$scratch/$copy/THIRD_PARTY_LICENSES.md"
done
# A changed weight must fail. Break the hard link first so the pnpm store stays intact.
heads=node_modules/@bigspinai/bullseye/models/heads
cp "$heads" heads.good && rm "$heads" && { cat heads.good; printf x; } > "$heads"
if node "$npm_execpath" exec bullseye verify > verify.log 2>&1; then
  echo 'verify passed with a changed weight' >&2; exit 1
fi
grep -q 'Integrity check failed: heads' verify.log
rm "$heads" && cp heads.good "$heads"

# Resolve the distributed declarations as both a Node and a browser application would.
for mode in NodeNext Bundler; do
  module=NodeNext
  if [[ $mode == Bundler ]]; then module=ESNext; fi
  "$root/node_modules/.bin/tsc" --target ES2022 --module "$module" --moduleResolution "$mode" \
    --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --verbatimModuleSyntax \
    --noEmit recipes/*.ts tests/types.ts
done
node --test tests/*.test.mjs
