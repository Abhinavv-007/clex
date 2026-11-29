#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  printf 'Usage: %s <driped-proof-path>\n' "$0" >&2
  exit 2
fi

proof_root="$(cd "$1" && pwd)"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_commit="67766967b76e6810db6b7614e00f3ec1952964e5"
source_tree="$(git -C "$proof_root" rev-parse "$source_commit:packages/proof")"
current_tree="$(git -C "$proof_root" rev-parse "HEAD:packages/proof")"

if [[ "$source_tree" != "$current_tree" ]]; then
  printf 'packages/proof differs from pinned source commit %s\n' "$source_commit" >&2
  exit 1
fi

(
  cd "$proof_root"
  pnpm --filter @driped/proof build
)

target="$repo_root/packages/driped-proof"
mkdir -p "$target/dist" "$repo_root/vendor/@driped"
cp -R "$proof_root/packages/proof/dist/." "$target/dist/"
dist_hash="$(
  cd "$target"
  find dist -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -d ' ' -f 1
)"
printf '%s\nproof dist sha256:%s\n' "$source_commit" "$dist_hash" > "$repo_root/vendor/@driped/VERSION"
