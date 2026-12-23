/* global AudioWorkletProcessor, registerProcessor */
// Packets of a tenth of a second: 1600 samples at 16 kHz.
class Listen extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(1600);
    this.used = 0;
  }

  process(inputs) {
    for (const sample of inputs[0][0] ?? []) {
      const value = Math.max(-1, Math.min(1, sample));
      this.block[this.used++] = Math.round(value * 32767);
      if (this.used === this.block.length) {
        const pcm = this.block.slice().buffer;
        this.port.postMessage(pcm, [pcm]);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("listen", Listen);
