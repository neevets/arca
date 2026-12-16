#!/usr/bin/env bash
# Builds the browser version on Vercel: the build image has Node but no Rust, so this
# installs the Rust toolchain, the wasm32 target, wasm-bindgen (at the version in
# Cargo.lock) and clang (for SQLCipher's C code), then runs `pnpm build:site`.
set -euo pipefail

if ! command -v cargo > /dev/null; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs |
    sh -s -- -y --profile minimal --default-toolchain stable --target wasm32-unknown-unknown
fi
export PATH="$HOME/.cargo/bin:$PATH"
rustup target add wasm32-unknown-unknown

if ! command -v clang > /dev/null; then
  dnf install -y clang
fi

bin=/tmp/arca-bin
mkdir -p "$bin"
export PATH="$bin:$PATH"
version=$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"$/\1/p')
if [ "$(wasm-bindgen --version 2> /dev/null | cut -d' ' -f2)" != "$version" ]; then
  name="wasm-bindgen-$version-x86_64-unknown-linux-musl"
  curl -sSfL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/$name.tar.gz" |
    tar -xz -C /tmp
  install "/tmp/$name/wasm-bindgen" "$bin/"
fi

pnpm build:site
