/** The parts of sherpa-onnx-node used here; the package ships no types of its own. */
declare module "sherpa-onnx-node" {
  interface Stream {
    acceptWaveform(o: { samples: Float32Array; sampleRate: number }): void;
    inputFinished(): void;
  }
  export class OnlineRecognizer {
    constructor(config: object);
    createStream(): Stream;
    isReady(s: Stream): boolean;
    isEndpoint(s: Stream): boolean;
    decode(s: Stream): void;
    reset(s: Stream): void;
    getResult(s: Stream): { tokens: string[]; timestamps: number[]; start_time?: number };
  }
  export class OfflineSpeakerDiarization {
    constructor(config: object);
    process(samples: Float32Array): { start: number; end: number; speaker: number }[];
  }
  export class SpeakerEmbeddingExtractor {
    constructor(config: object);
    createStream(): Stream;
    isReady(s: Stream): boolean;
    compute(s: Stream): Float32Array;
  }
}
