// review:unreviewed

import { useEffect, useState } from 'react';
import { useUIStore } from '~/modules/common/ui-store';
import { levelOfDecibels } from '~/modules/common/waveform';

// One read covers about 85 ms at 48 kHz: the span between two reads of the waveform
const sampleCount = 4096;

/** The level of a stretch of samples, from 0 to 1. Only samples that are all zero, as a muted microphone sends, read 0. */
const levelOf = (samples: Float32Array) => {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  if (sum === 0) return 0;
  return levelOfDecibels(10 * Math.log10(sum / samples.length));
};

export interface OpenMicrophone {
  stream: MediaStream;
  /** The input the browser opened; some browsers do not tell. */
  deviceId: string | null;
  /** The level of the last 85 ms, from 0 to 1. */
  readLevel: () => number;
}

const release = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

// Chrome answers an `ideal` input with the default one. A picked input that is gone or will not open gives way to the default
const openInput = (microphoneId: string | null) => {
  const openDefault = () => navigator.mediaDevices.getUserMedia({ audio: true });
  if (!microphoneId) return openDefault();
  return navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: microphoneId } } }).catch(openDefault);
};

/**
 * The microphone, open while the component is mounted, on the input picked in the UI store.
 * `inputs` lists the browser's inputs once it may name them, after the first permission.
 */
export function useMicrophone() {
  const microphoneId = useUIStore((state) => state.microphoneId);
  const [microphone, setMicrophone] = useState<OpenMicrophone | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    let current = true;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;

    const listInputs = () =>
      void navigator.mediaDevices.enumerateDevices().then(
        (devices) => {
          if (current) setInputs(devices.filter((device) => device.kind === 'audioinput'));
        },
        () => {},
      );

    void openInput(microphoneId)
      .then((opened) => {
        if (!current) return release(opened);
        stream = opened;
        context = new AudioContext();
        // A context made away from a click may start suspended, and reads silence until it runs
        void context.resume().catch(() => {});
        const analyser = context.createAnalyser();
        analyser.fftSize = sampleCount;
        context.createMediaStreamSource(opened).connect(analyser);
        const samples = new Float32Array(sampleCount);
        const track = opened.getAudioTracks().at(0);
        // An input unplugged ends its track
        track?.addEventListener('ended', () => {
          if (current) setFailed(true);
        });
        setMicrophone({
          stream: opened,
          deviceId: track?.getSettings().deviceId ?? null,
          readLevel: () => {
            analyser.getFloatTimeDomainData(samples);
            return levelOf(samples);
          },
        });
        listInputs();
      })
      .catch(() => {
        if (current) setFailed(true);
      });

    navigator.mediaDevices.addEventListener('devicechange', listInputs);
    return () => {
      current = false;
      navigator.mediaDevices.removeEventListener('devicechange', listInputs);
      if (stream) release(stream);
      void context?.close();
      setMicrophone(null);
    };
  }, [microphoneId, attempt]);

  const retry = () => {
    setFailed(false);
    setAttempt((count) => count + 1);
  };

  return { microphone, failed, inputs, retry };
}
