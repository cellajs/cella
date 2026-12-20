// review:unreviewed

import { useEffect, useRef, useState } from 'react';
import type { OpenMicrophone } from '~/modules/common/uploader/use-microphone';

// Safari records only mp4
const audioTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
/** One level a tick: the waveform's bar width in time. */
const tickMs = 100;

interface Recording {
  microphone: OpenMicrophone;
  startedAt: number;
}

/** The open microphone's last `count` levels, one a tick, read only while `microphone` is given. */
export function useHeardLevels(microphone: OpenMicrophone | null, count: number) {
  const [levels, setLevels] = useState<number[]>([]);

  useEffect(() => {
    if (!microphone) return;
    const timer = setInterval(() => setLevels((heard) => [...heard.slice(1 - count), microphone.readLevel()]), tickMs);
    return () => clearInterval(timer);
  }, [microphone, count]);

  return levels;
}

/**
 * Records the open microphone and reads its level once a tick; `onRecorded` gets each recording with those levels.
 * Leaving mid-recording stops it, and `onRecorded` still gets the recording.
 */
export function useAudioRecorder(onRecorded: (blob: Blob, levels: number[]) => void) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  // The event that ends a recording reads the levels after the last render
  const levelsRef = useRef<number[]>([]);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      levelsRef.current = [...levelsRef.current, recording.microphone.readLevel()];
      setLevels(levelsRef.current);
      setSeconds(Math.floor((Date.now() - recording.startedAt) / 1000));
    }, tickMs);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => () => recorderRef.current?.stop(), []);

  const start = (microphone: OpenMicrophone) => {
    if (recorderRef.current) return;
    const mimeType = audioTypes.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(microphone.stream, { mimeType });
    const chunks: Blob[] = [];

    recorder.addEventListener('dataavailable', (event) => chunks.push(event.data));
    recorder.addEventListener('stop', () => {
      recorderRef.current = null;
      onRecorded(new Blob(chunks, { type: recorder.mimeType }), levelsRef.current);
      levelsRef.current = [];
      setLevels([]);
      setSeconds(0);
      setRecording(null);
    });

    recorder.start();
    recorderRef.current = recorder;
    setRecording({ microphone, startedAt: Date.now() });
  };

  const stop = () => recorderRef.current?.stop();

  return { recording: recording !== null, seconds, levels, start, stop };
}
