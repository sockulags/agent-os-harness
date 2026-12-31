#!/usr/bin/env bash
# Rebuild the checked-in worker dependency. Run from the workspace root with
# the pinned Rust toolchain, after rustup target add wasm32-unknown-unknown.
set -euo pipefail
src=${1:?Pass the path to a dkaraush/tinyasr checkout}
rev=c2e03f26442ab2e4b9e14c3919a85eede2f86d84
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -C "$src" archive "$rev" Cargo.toml src web/wasm | tar -xf - -C "$work"

# The stock text API extracts phrases from prose and filters short words.
# Feed explicit project terms to the same API the Rust client uses instead.
patch -d "$work" -p1 <<'PATCH'
--- a/src/ffi.rs
+++ b/src/ffi.rs
@@ -484,3 +484,2 @@
-    let (t, d, c) = unsafe { (text(title), text(description), text(caption)) };
-    let sources = [(t, 2.0f32), (c, 1.3f32), (d, 1.0f32)];
-    s.s.set_context(&sources, score);
+    let _ = (description, caption);
+    s.s.set_context_phrases(&unsafe { text(title) }.lines().collect::<Vec<_>>(), score);
PATCH
export RUSTFLAGS="-C target-feature=+simd128,+relaxed-simd -C strip=symbols --remap-path-prefix=$work=."
cargo build --manifest-path "$work/web/wasm/Cargo.toml" --offline --release --target wasm32-unknown-unknown
cp "$work/web/wasm/target/wasm32-unknown-unknown/release/tinyasr_web.wasm" apps/desktop/public/tinyasr/stream.wasm
chmod 644 apps/desktop/public/tinyasr/stream.wasm
