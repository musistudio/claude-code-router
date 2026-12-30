#!/bin/sh
# Standalone builds always export the pinned RestAI tag.
set -eu
action=${1:-build}
case "$action" in
    build|test) ;;
    *) echo "Usage: $0 [build|test]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
version=$(tr -d '\r\n' < native/RESTAI_VERSION)
if ! printf '%s\n' "$version" | grep -Eq '^v[0-9]+[.][0-9]+[.][0-9]+$'; then
    echo "Expected a vX.Y.Z tag in native/RESTAI_VERSION." >&2
    exit 1
fi
source_dir=${MIWU_RESTAI_DIR:-../../restai}
if ! git -C "$source_dir" cat-file -e "refs/tags/$version^{commit}" 2>/dev/null; then
    if [ -n "${MIWU_RESTAI_DIR:-}" ]; then
        echo "MIWU_RESTAI_DIR does not contain RestAI version $version" >&2
        exit 1
    fi
    source_dir=".tmp/restai-$version"
    if ! git -C "$source_dir" cat-file -e "refs/tags/$version^{commit}" 2>/dev/null; then
        git init -q "$source_dir"
        remote=https://github.com/The-NeXT-AI/restai.git
        if [ "$(git -C ../../restai remote get-url origin 2>/dev/null || true)" = "git@github.com:The-NeXT-AI/restai.git" ]; then
            remote=git@github.com:The-NeXT-AI/restai.git
        fi
        git -C "$source_dir" fetch --depth=1 "$remote" tag "$version"
    fi
fi

# Use a separate cache to make standalone and desktop builds independent.
stage=".tmp/standalone-$version"
if [ ! -f "$stage/.ready" ]; then
    mkdir -p "$stage"
    git -C "$source_dir" archive "refs/tags/$version" src/embed src/gateway_runtime src/kernel vendor > "$stage/restai.tar"
    tar -xf "$stage/restai.tar" -C "$stage"
    printf '%s\n' "$version" > "$stage/.ready"
fi

# Build with the distribution lockfile, even when the sibling working tree
# has uncommitted changes to its manifest or dependencies.
mkdir -p "$stage/miwu"
if [ ! -e "$stage/miwu/src" ]; then
    ln -s ../../../native/src "$stage/miwu/src"
fi
sed 's|../../../restai/|../|' native/Cargo.toml > "$stage/miwu/Cargo.toml"
cp native/Cargo.lock "$stage/miwu/Cargo.lock"
cargo "$action" --locked --release --manifest-path "$stage/miwu/Cargo.toml" --target-dir native/target
