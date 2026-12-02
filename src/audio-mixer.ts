import {
  float32ToPcm16Bytes,
  resampleMonoLinear,
} from "./audio";
import { t } from "./i18n";

const TARGET_SAMPLE_RATE = 16_000;
const PACKET_SAMPLES = 3_200;
const LEVEL_INTERVAL_MS = 100;
const SILENCE_THRESHOLD = 0.01;
const DEFAULT_SILENCE_DURATION_MS = 30_000;

export class SilenceMonitor {
  private silentSince = 0;
  private notified = false;

  constructor(
    private readonly durationMs: number,
    private readonly onSilence: () => void,
  ) {}

  observe(level: number, now: number): void {
    if (level > SILENCE_THRESHOLD) {
      this.reset();
      return;
    }
    if (this.silentSince === 0) {
      this.silentSince = now;
      return;
    }
    if (!this.notified && now - this.silentSince >= this.durationMs) {
      this.notified = true;
      this.onSilence();
    }
  }

  reset(): void {
    this.silentSince = 0;
    this.notified = false;
  }
}

export function calculateRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let squareSum = 0;
  for (const sample of samples) {
    const finite = Number.isFinite(sample) ? sample : 0;
    const clipped = Math.max(-1, Math.min(1, finite));
    squareSum += clipped * clipped;
  }
  return Math.min(1, Math.sqrt(squareSum / samples.length));
}

export function smoothInputLevel(previous: number, next: number): number {
  const boundedPrevious = Math.max(0, Math.min(1, previous));
  const boundedNext = Math.max(0, Math.min(1, next));
  const response = boundedNext >= boundedPrevious ? 0.65 : 0.22;
  return boundedPrevious + (boundedNext - boundedPrevious) * response;
}

export class PcmPacketizer {
  private pending: number[] = [];

  push(samples: Float32Array, sourceRate: number): Uint8Array[] {
    const resampled = resampleMonoLinear(
      samples,
      sourceRate,
      TARGET_SAMPLE_RATE,
    );
    this.pending.push(...resampled);
    const packets: Uint8Array[] = [];
    while (this.pending.length >= PACKET_SAMPLES) {
      packets.push(float32ToPcm16Bytes(
        new Float32Array(this.pending.splice(0, PACKET_SAMPLES)),
      ));
    }
    return packets;
  }

  flush(): Uint8Array | null {
    if (this.pending.length === 0) {
      return null;
    }
    const final = float32ToPcm16Bytes(new Float32Array(this.pending));
    this.pending = [];
    return final;
  }
}

export interface LiveAudioMixerOptions {
  onPacket: (packet: Uint8Array) => void;
  onLevel: (level: number) => void;
  onSilence?: () => void;
  silenceDurationMs?: number;
}

export class LiveAudioMixer {
  private context: AudioContext | null = null;
  private sources: MediaStreamAudioSourceNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private recordingDestination: MediaStreamAudioDestinationNode | null = null;
  private readonly packetizer = new PcmPacketizer();
  private level = 0;
  private lastLevelAt = 0;
  private pcmRunning = false;
  private readonly silenceMonitor: SilenceMonitor | null;

  constructor(
    private readonly ownerWindow: Window & typeof globalThis,
    private readonly options: LiveAudioMixerOptions,
  ) {
    this.silenceMonitor = options.onSilence
      ? new SilenceMonitor(
        options.silenceDurationMs ?? DEFAULT_SILENCE_DURATION_MS,
        options.onSilence,
      )
      : null;
  }

  async start(streams: MediaStream[]): Promise<MediaStream> {
    if (this.context) {
      throw new Error(t("实时音频混音已经开始", "Live audio mixing has already started"));
    }
    if (streams.length === 0) {
      throw new Error(t("没有可用于转写的音频输入", "No audio input available for transcription"));
    }
    const context = new this.ownerWindow.AudioContext();
    this.context = context;
    if (context.state !== "running") {
      await context.resume().catch(() => undefined);
    }
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.18;
    this.compressor = compressor;

    this.sources = streams.map((stream) => {
      const source = context.createMediaStreamSource(stream);
      source.connect(compressor);
      return source;
    });

    const processor = context.createScriptProcessor(4_096, 1, 1);
    const silentGain = context.createGain();
    const recordingDestination = context.createMediaStreamDestination();
    // Use an inaudible non-zero gain (1e-6, -120dB) to prevent WebKit dead-code elimination / mute optimization
    silentGain.gain.value = 0.000001;
    this.processor = processor;
    this.silentGain = silentGain;
    this.recordingDestination = recordingDestination;
    this.pcmRunning = true;

    // Retain global reference to prevent WebKit GC from collecting active processor
    const win = this.ownerWindow as any;
    if (!win.__CRISP_ASR_ACTIVE_NODES__) {
      win.__CRISP_ASR_ACTIVE_NODES__ = new Set();
    }
    win.__CRISP_ASR_ACTIVE_NODES__.add(processor);
    for (const src of this.sources) {
      win.__CRISP_ASR_ACTIVE_NODES__.add(src);
    }

    processor.onaudioprocess = (event) => {
      if (context.state === "suspended") {
        void context.resume();
      }
      const input = event.inputBuffer.getChannelData(0);
      const nextLevel = calculateRmsLevel(input);
      this.level = smoothInputLevel(this.level, nextLevel);
      const now = Date.now();
      if (now - this.lastLevelAt >= LEVEL_INTERVAL_MS) {
        this.lastLevelAt = now;
        this.options.onLevel(this.level);
      }
      this.silenceMonitor?.observe(this.level, now);
      for (
        const packet of this.packetizer.push(
          input,
          event.inputBuffer.sampleRate,
        )
      ) {
        this.options.onPacket(packet);
      }
    };

    compressor.connect(processor);
    compressor.connect(recordingDestination);
    processor.connect(silentGain);
    silentGain.connect(context.destination);
    return recordingDestination.stream;
  }

  stopPcm(): void {
    if (!this.pcmRunning) {
      return;
    }
    this.pcmRunning = false;
    this.silenceMonitor?.reset();
    if (this.processor) {
      const win = this.ownerWindow as any;
      win.__CRISP_ASR_ACTIVE_NODES__?.delete(this.processor);
      this.processor.onaudioprocess = null;
      this.compressor?.disconnect(this.processor);
      this.processor.disconnect();
    }
    this.silentGain?.disconnect();
    const finalPacket = this.packetizer.flush();
    if (finalPacket) {
      this.options.onPacket(finalPacket);
    }
    this.level = 0;
    this.options.onLevel(0);
  }

  async close(): Promise<void> {
    this.stopPcm();
    const win = this.ownerWindow as any;
    for (const source of this.sources) {
      win.__CRISP_ASR_ACTIVE_NODES__?.delete(source);
      source.disconnect();
    }
    this.sources = [];
    this.compressor?.disconnect();
    this.compressor = null;
    this.processor = null;
    this.silentGain = null;
    for (const track of this.recordingDestination?.stream.getTracks() ?? []) {
      track.stop();
    }
    this.recordingDestination?.disconnect();
    this.recordingDestination = null;
    if (this.context) {
      await this.context.close().catch(() => undefined);
      this.context = null;
    }
  }
}
