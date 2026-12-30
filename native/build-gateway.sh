#!/bin/sh
# Standalone builds always export the locked RestAI commit.
set -eu
action=${1:-build}
case "$action" in
    build|test) ;;
    *) echo "Usage: $0 [build|test]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
revision=$(tr -d '\r\n' < native/RESTAI_REV)
if ! printf '%s\n' "$revision" | grep -Eq '^[0-9a-f]{40}$'; then
    echo "Expected a full commit SHA in native/RESTAI_REV." >&2
    exit 1
fi
source_dir=${MIWU_RESTAI_DIR:-../../restai}
if ! git -C "$source_dir" cat-file -e "$revision^{commit}" 2>/dev/null; then
    if [ -n "${MIWU_RESTAI_DIR:-}" ]; then
        echo "MIWU_RESTAI_DIR does not contain RestAI revision $revision" >&2
        exit 1
    fi
    source_dir=".tmp/restai-$revision"
    if ! git -C "$source_dir" cat-file -e "$revision^{commit}" 2>/dev/null; then
        git init -q "$source_dir"
        remote=https://github.com/musistudio/restai.git
        if [ "$(git -C ../../restai remote get-url origin 2>/dev/null || true)" = "git@github.com:musistudio/restai.git" ]; then
            remote=git@github.com:musistudio/restai.git
        fi
        git -C "$source_dir" fetch --depth=1 "$remote" "$revision"
    fi
fi

# Use a separate cache to make standalone and desktop builds independent.
hook=native/restai-upstream-headers.patch
stage=".tmp/standalone-$revision-$(git hash-object "$hook")"
if [ ! -f "$stage/.ready" ]; then
    mkdir -p "$stage"
    git -C "$source_dir" archive "$revision" src/embed src/gateway_runtime src/kernel vendor > "$stage/restai.tar"
    tar -xf "$stage/restai.tar" -C "$stage"
    git apply --directory="$stage" "$hook"
    printf '%s\n' "$revision" > "$stage/.ready"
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
