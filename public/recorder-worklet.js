/** Runs beside the page, so a busy page never drops sound. Sends 16 bit samples and how loud they were. */
class Recorder extends AudioWorkletProcessor {
  samples = new Int16Array(4000);
  used = 0;
  peak = 0;
  constructor() {
    super();
    // Finish asks for the part-filled block, so it is sent now and not left in here.
    this.port.onmessage = () => {
      const samples = this.samples.slice(0, this.used);
      this.port.postMessage({ samples, peak: this.peak, last: true }, [samples.buffer]);
      this.used = 0;
      this.peak = 0;
    };
  }
  process([input]) {
    for (const x of input?.[0] ?? []) {
      this.samples[this.used++] = Math.max(-1, Math.min(1, x)) * 32767;
      this.peak = Math.max(this.peak, Math.abs(x));
      if (this.used < this.samples.length) continue;
      this.port.postMessage({ samples: this.samples, peak: this.peak }, [this.samples.buffer]);
      this.samples = new Int16Array(4000);
      this.used = 0;
      this.peak = 0;
    }
    return true;
  }
}
registerProcessor("recorder", Recorder);

// The browser loads a worklet as a module; saying so lets the test import it.
export {};
