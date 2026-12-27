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
  export class Vad {
    constructor(config: object, bufferSeconds: number);
    acceptWaveform(samples: Float32Array): void;
    flush(): void;
    reset(): void;
    isEmpty(): boolean;
    front(externalBuffer: boolean): { start: number; samples: Float32Array };
    pop(): void;
  }
  interface OfflineStream {
    acceptWaveform(o: { samples: Float32Array; sampleRate: number }): void;
    setOption(key: string, value: string): void;
  }
  export class OfflineRecognizer {
    constructor(config: object);
    createStream(): OfflineStream;
    decodeAsync(s: OfflineStream): Promise<{ text: string; tokens: string[]; timestamps: number[] }>;
  }
  export class SpeakerEmbeddingExtractor {
    constructor(config: object);
    createStream(): Stream;
    isReady(s: Stream): boolean;
    compute(s: Stream, externalBuffer: boolean): Float32Array;
  }
  /** Speaker-change segmentation (pyannote) with clustering, over a whole recording. Used by scripts/score-voices.ts. */
  export class OfflineSpeakerDiarization {
    constructor(config: object);
    process(samples: Float32Array): { start: number; end: number; speaker: number }[];
    /** Changes only the clustering, so one loaded diarizer serves several settings. */
    setConfig(config: { clustering: { numClusters: number; threshold: number } }): void;
  }
}
