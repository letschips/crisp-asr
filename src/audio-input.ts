import { t } from "./i18n";
export interface MicrophoneDevice {
  deviceId: string;
  label: string;
}

interface DeviceInfoLike {
  kind: string;
  deviceId: string;
  label: string;
}

export interface AudioMediaDevices {
  enumerateDevices?: () => Promise<DeviceInfoLike[]>;
  getUserMedia?: (
    constraints: MediaStreamConstraints,
  ) => Promise<MediaStream>;
}

export interface MicrophoneChangeSource {
  addEventListener?: (
    type: "devicechange",
    listener: () => void,
  ) => void;
  removeEventListener?: (
    type: "devicechange",
    listener: () => void,
  ) => void;
}

export interface AcquiredAudioInputs {
  audioStreams: MediaStream[];
  microphone: MicrophoneInputInfo;
  stop: () => void;
}

export interface MicrophoneInputInfo {
  deviceId: string;
  label: string;
  usedDefaultFallback: boolean;
}

export function subscribeToMicrophoneChanges(
  source: MicrophoneChangeSource,
  onChange: () => void,
): () => void {
  if (!source.addEventListener || !source.removeEventListener) {
    return () => undefined;
  }
  source.addEventListener("devicechange", onChange);
  return () => {
    source.removeEventListener?.("devicechange", onChange);
  };
}

export async function listMicrophoneDevices(
  mediaDevices: Pick<AudioMediaDevices, "enumerateDevices">,
): Promise<MicrophoneDevice[]> {
  const entries = await mediaDevices.enumerateDevices?.() ?? [];
  const microphones = entries.filter((entry) =>
    entry.kind === "audioinput" && entry.deviceId !== "default"
  );
  return [
    { deviceId: "default", label: t("系统默认", "System default") },
    ...microphones.map((entry, index) => ({
      deviceId: entry.deviceId,
      label: entry.label.trim() || t(`麦克风 ${index + 1}`, `Microphone ${index + 1}`),
    })),
  ];
}

export function resolveMicrophoneDeviceId(
  savedDeviceId: string,
  devices: MicrophoneDevice[],
): string {
  return devices.some((device) => device.deviceId === savedDeviceId)
    ? savedDeviceId
    : "default";
}

export function microphoneAvailability(
  preferredDeviceId: string,
  devices: readonly MicrophoneDevice[],
): "available" | "missing" {
  return preferredDeviceId === "default"
    || devices.some((device) => device.deviceId === preferredDeviceId)
    ? "available"
    : "missing";
}

export function preservePreferredMicrophone(
  devices: MicrophoneDevice[],
  preferredDeviceId: string,
): MicrophoneDevice[] {
  if (
    preferredDeviceId === "default"
    || devices.some((device) => device.deviceId === preferredDeviceId)
  ) {
    return devices;
  }
  return [
    ...devices,
    {
      deviceId: preferredDeviceId,
      label: t("已选麦克风（当前不可用）", "Selected microphone (unavailable)"),
    },
  ];
}

function microphoneConstraints(deviceId: string): MediaTrackConstraints {
  return {
    ...(deviceId !== "default"
      ? { deviceId: { exact: deviceId } }
      : {}),
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
}

function missingSelectedDevice(error: unknown): boolean {
  return error instanceof DOMException
    && (error.name === "OverconstrainedError" || error.name === "NotFoundError");
}

function stopStreams(streams: MediaStream[]): void {
  const stopped = new Set<MediaStreamTrack>();
  for (const stream of streams) {
    for (const track of stream.getTracks()) {
      if (!stopped.has(track)) {
        stopped.add(track);
        track.stop();
      }
    }
  }
}

export async function acquireAudioInputs(
  mediaDevices: AudioMediaDevices,
  microphoneDeviceId: string,
  onInputEnded: () => void,
): Promise<AcquiredAudioInputs> {
  const acquired: MediaStream[] = [];
  let usedDefaultFallback = false;
  try {
    if (!mediaDevices.getUserMedia) {
      throw new Error(t("当前环境无法访问麦克风", "Microphone is not available in this environment"));
    }
    let microphone: MediaStream;
    try {
      microphone = await mediaDevices.getUserMedia({
        audio: microphoneConstraints(microphoneDeviceId),
      });
    } catch (error) {
      if (
        microphoneDeviceId === "default"
        || !missingSelectedDevice(error)
      ) {
        throw error;
      }
      microphone = await mediaDevices.getUserMedia({
        audio: microphoneConstraints("default"),
      });
      usedDefaultFallback = true;
    }
    acquired.push(microphone);
  } catch (error) {
    stopStreams(acquired);
    throw error;
  }

  let stopped = false;
  let ended = false;
  const tracks = acquired.flatMap((stream) => stream.getTracks());
  const microphoneTrack = acquired[0]?.getAudioTracks()[0] ?? tracks[0];
  const microphoneSettings = microphoneTrack?.getSettings?.();
  const handleEnded = (): void => {
    if (stopped || ended) {
      return;
    }
    ended = true;
    onInputEnded();
  };
  for (const track of tracks) {
    track.addEventListener("ended", handleEnded);
  }

  return {
    audioStreams: acquired,
    microphone: {
      deviceId: microphoneSettings?.deviceId
        ?? (usedDefaultFallback ? "default" : microphoneDeviceId),
      label: microphoneTrack?.label?.trim() || t("系统默认", "System default"),
      usedDefaultFallback,
    },
    stop: () => {
      if (stopped) {
        return;
      }
      stopped = true;
      for (const track of tracks) {
        track.removeEventListener("ended", handleEnded);
      }
      stopStreams(acquired);
    },
  };
}
