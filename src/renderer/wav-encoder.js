"use strict";

(function (root, factory) {
  const encoder = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = encoder;
  } else {
    root.SparkWavEncoder = encoder;
  }
})(typeof globalThis === "object" ? globalThis : this, function () {
  const SAMPLE_RATE = 16000;
  const MAX_SECONDS = 10;
  const MAX_SAMPLES = SAMPLE_RATE * MAX_SECONDS;

  function calculateRms(samples) {
    if (!(samples instanceof Float32Array) || samples.length === 0) {
      throw new RangeError("Audio must contain at least one sample.");
    }

    let sumOfSquares = 0;
    for (let index = 0; index < samples.length; index += 1) {
      sumOfSquares += samples[index] * samples[index];
    }
    return Math.sqrt(sumOfSquares / samples.length);
  }

  function encodePcmWav(samples) {
    if (!(samples instanceof Float32Array) || samples.length === 0 || samples.length > MAX_SAMPLES) {
      throw new RangeError("Audio must contain between 1 and 160000 samples.");
    }

    const dataLength = samples.length * 2;
    const wav = new ArrayBuffer(44 + dataLength);
    const view = new DataView(wav);
    const writeString = (offset, value) => {
      for (let index = 0; index < value.length; index += 1) {
        view.setUint8(offset + index, value.charCodeAt(index));
      }
    };

    writeString(0, "RIFF");
    view.setUint32(4, 36 + dataLength, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, SAMPLE_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, dataLength, true);

    for (let index = 0; index < samples.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, samples[index]));
      view.setInt16(44 + index * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
    }

    return wav;
  }

  return { calculateRms, encodePcmWav, MAX_SAMPLES, SAMPLE_RATE };
});
