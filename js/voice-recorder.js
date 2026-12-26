(function () {
  "use strict";

  const processorUrl = new URL("voice-capture-worklet.js?v=1", document.currentScript.src);
  const maxSeconds = 10;

  // A short mono WAV works for both the native audio player and the same
  // 24 kHz decoder, silence checks and voice extraction as imported files.
  function wav(samples, rate) {
    const bytes = samples.length * 2;
    const view = new DataView(new ArrayBuffer(44 + bytes));
    function tag(offset, text) {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    }
    tag(0, "RIFF");
    view.setUint32(4, 36 + bytes, true);
    tag(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, "data");
    view.setUint32(40, bytes, true);
    for (let i = 0; i < samples.length; i++) {
      view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
    }
    return new File([view.buffer], "recording.wav", { type: "audio/wav" });
  }

  function start({ onStart, onTick, onFinish, onError }) {
    let context, stream, input, capture, timer, samples, rate;
    let length = 0;
    let closed = false;

    function cancel() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      input?.disconnect();
      if (capture) {
        capture.port.close();
        capture.disconnect();
      }
      context?.close().catch(() => {});
    }

    function fail(key = "speech.micFailed") {
      if (closed) return;
      cancel();
      queueMicrotask(() => onError(key));
    }

    function stop() {
      if (closed) return;
      if (!length) return fail();
      if (length < 3 * rate) return fail("speech.recordTooShort");
      const audio = samples.subarray(0, length);
      if (!audio.some(sample => Math.abs(sample) > 0.002)) return fail();
      cancel();
      onFinish(wav(audio, rate));
    }

    async function requestMicrophone(devices) {
      // Preserve the speaker's dynamics and tone. Keep each preference
      // optional so hardware with built-in processing can still record.
      const audio = {
        channelCount: { ideal: 1 },
        autoGainControl: { ideal: false },
        echoCancellation: { ideal: false },
        noiseSuppression: { ideal: false }
      };
      try {
        return await devices.getUserMedia({ audio });
      } catch (error) {
        // Only older implementations rejecting the constraints may retry.
        // Never prompt again after cancellation or a permission error.
        if (closed || !["TypeError", "OverconstrainedError", "ConstraintNotSatisfiedError"].includes(error.name)) {
          throw error;
        }
        return devices.getUserMedia({ audio: true });
      }
    }

    async function connect() {
      const devices = window.navigator?.mediaDevices;
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!devices?.getUserMedia || !AudioContext || !window.AudioWorkletNode) {
        return fail("speech.micUnavailable");
      }
      context = new AudioContext();
      if (!context.audioWorklet) return fail("speech.micUnavailable");
      // Resume in the click handler. Permission can resolve after the dialog
      // has already closed or even after a new recording has started.
      await Promise.all([
        context.resume(),
        context.audioWorklet.addModule(processorUrl.href),
        requestMicrophone(devices).then(granted => {
          if (closed) return granted.getTracks().forEach(track => track.stop());
          stream = granted;
          for (const track of stream.getAudioTracks()) track.onended = () => fail();
          timer = setTimeout(() => fail(), 6000);
        })
      ]);
      if (closed) return;
      rate = context.sampleRate;
      samples = new Float32Array(rate * maxSeconds);
      input = context.createMediaStreamSource(stream);
      capture = new window.AudioWorkletNode(context, "voice-capture", { channelCount: 1, channelCountMode: "explicit" });
      capture.onprocessorerror = () => fail();
      capture.port.onmessage = ({ data }) => {
        if (closed || !data.length) return;
        if (!length) {
          clearTimeout(timer);
          timer = setTimeout(stop, maxSeconds * 1000);
          onStart();
        }
        const block = data.subarray(0, samples.length - length);
        samples.set(block, length);
        length += block.length;
        onTick(length / rate);
        if (length === samples.length) stop();
      };
      input.connect(capture);
      capture.connect(context.destination);
    }

    // Report setup failures asynchronously, after the caller has the handle.
    connect().catch(error => fail(error.name === "NotAllowedError" || error.name === "SecurityError"
      ? "speech.micDenied" : "speech.micFailed"));
    return { stop, cancel };
  }

  window.VoiceRecorder = { start };
})();
