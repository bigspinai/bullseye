#!/usr/bin/env bash
# Print the package version and whether it still needs publishing.
set -euo pipefail
version=$(node -p 'require("./package.json").version')
if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-beta\.[0-9]+)?$ ]]; then
  echo "Unsupported version: $version" >&2; exit 1
fi
publish=true
if git rev-parse --quiet --verify "refs/tags/v$version" > /dev/null; then publish=false; fi
printf 'version=%s\npublish=%s\n' "$version" "$publish"
