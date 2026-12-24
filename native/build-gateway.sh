#!/bin/sh
# Standalone build for Unix hosts. Keep the pinned patch order in sync with
# build/restai.mjs. Never patch the developer's RestAI checkout in place.
set -eu
action=${1:-build}
case "$action" in
    build|test) ;;
    *) echo "Usage: $0 [build|test]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
revision=$(cat native/RESTAI_REV)
source_dir=${CCR_RESTAI_DIR:-../../restai}
if [ ! -d "$source_dir/src/embed" ]; then
    if [ -n "${CCR_RESTAI_DIR:-}" ]; then
        echo "Missing RestAI source directory" >&2
        exit 1
    fi
    source_dir=".tmp/restai-$revision"
    if ! git -C "$source_dir" cat-file -e "$revision^{commit}" 2>/dev/null; then
        git init -q "$source_dir"
        git -C "$source_dir" fetch --depth=1 https://github.com/musistudio/restai.git "$revision"
    fi
fi

set -- native/restai-proxy.patch native/restai-extensions.patch native/restai-websocket.patch \
    native/restai-reasoning.patch native/restai-compatibility.patch
# Use a separate cache to make standalone and desktop builds independent.
key=$({ printf '%s' "$revision"; cat "$@"; } | git hash-object --stdin)
stage=".tmp/standalone-$key"
if [ ! -f "$stage/.ready" ]; then
    mkdir -p "$stage"
    git -C "$source_dir" archive "$revision" src/embed src/gateway_runtime src/kernel vendor > "$stage/restai.tar"
    tar -xf "$stage/restai.tar" -C "$stage"
    for patch in "$@"; do
        git apply --no-index --directory="$stage" "$patch"
    done
    printf '%s\n' "$revision" > "$stage/.ready"
fi

# Build with the distribution lockfile, even when the sibling working tree
# has uncommitted changes to its manifest or dependencies.
mkdir -p "$stage/ccr"
if [ ! -e "$stage/ccr/src" ]; then
    ln -s ../../../native/src "$stage/ccr/src"
fi
sed 's|../../../restai/|../|' native/Cargo.toml > "$stage/ccr/Cargo.toml"
cp native/Cargo.lock "$stage/ccr/Cargo.lock"
cargo "$action" --locked --release --manifest-path "$stage/ccr/Cargo.toml" --target-dir native/target
