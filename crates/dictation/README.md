# Chat dictation

The desktop feeds mono 16 kHz signed 16-bit little-endian PCM to one worker. The worker loads the
language model before the microphone opens. It keeps the model warm for a minute and discards it
on a language switch. Downloads are pinned to the same TinyASR revision as the Rust dependency.
The Rust dependency is a Git checkout that includes upstream weights, so allow a few GB for a
fresh developer build. The desktop package fetches only the requested model and voice detector.

With no project dictionary, both live and final decoding use beam 1. Custom terms switch on
TinyASR's context graph. Live refreshes remain greedy and sentence endings use beam 4. Explicit
whole-word corrections are applied locally in the composer, after recognition. Stop closes the
input queue. Every accepted packet runs before `Session::finish` and the last text event precedes
the stopped event. Hands-free has its own engine.

With KB-Whisper small, `phrases.rs` keeps the sound while TinyASR shows the words. When a sentence
is followed by a pause, or on Stop, KB-Whisper reads that sound and its text replaces TinyASR's.
If it hears nothing, TinyASR's words stay, and silence is never read. `replay` runs it with
`KB_WHISPER=1` and the model file in the same folder. whisper.cpp is built from source, which needs
CMake and libclang. The build targets AVX2, and older processors are told to use TinyASR.

## Compare against the live demo

Use a checkout of [TinyASR](https://github.com/dkaraush/tinyasr) at the revision pinned in
`Cargo.toml`, including `web/` and `models/`. Run from the workspace root with Chromium and
playwright-core installed. Set `PLAYWRIGHT_CORE` to its absolute directory if installed elsewhere.
Use the same file for each run. These commands produce one JSON record per clip.

```sh
export TINYASR=/path/to/tinyasr
export CHROME=/path/to/chromium
ffmpeg -i voice.wav -ac 1 -ar 16000 -f s16le voice.pcm
cargo build --locked --release -p harness-dictation --example replay
node crates/dictation/examples/demo.cjs "$TINYASR" sv voice.pcm voice.pcm voice.pcm > demo.jsonl
target/release/examples/replay "$TINYASR/models" sv voice.pcm voice.pcm voice.pcm > squad.jsonl
DICTATION_WORDS=GitHub,TypeScript,Squad target/release/examples/replay "$TINYASR/models" sv voice.pcm
```

Use `en` for English. Run the tests sequentially without other builds in progress. Both send
40 ms packets at recording speed with no added silence. The demo uses its own live Web Worker
with cross-origin isolation enabled. The native example uses the desktop worker without the
window or spelling replacements. Neither run needs a microphone or sends audio to a service.

- `first` measures milliseconds from capture start to the first nonempty text.
- `stop` measures milliseconds from the stop request after the last packet to the stopped event,
  including queued audio. Model initialization and drawing the text are outside both measurements.
- `maxLag` measures the worst delay in feeding a packet. `load` is separate in the native run.
- Compare medians on repeated runs. For quality, score the final `text` against independent
  references with the same word splitting and normalization on both sides. Count each recording
  once, including any insertions, deletions and substitutions.
