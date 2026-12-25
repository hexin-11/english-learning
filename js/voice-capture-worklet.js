// Take mono PCM directly so a recording can be decoded even on browsers
// whose native recorder produces fragmented MP4. Leave the output silent.
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(2048);
    this.used = 0;
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (let i = 0; i < samples.length; i++) {
      this.block[this.used++] = samples[i];
      if (this.used === this.block.length) {
        this.port.postMessage(this.block);
        this.used = 0;
      }
    }
    return true;
  }
}

registerProcessor("voice-capture", VoiceCapture);
