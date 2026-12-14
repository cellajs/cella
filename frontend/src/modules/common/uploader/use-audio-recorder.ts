// review:unreviewed

import { useEffect, useRef, useState } from 'react';

// Safari records only mp4
const audioTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

/** Records the microphone; `start` rejects when the browser refuses it. */
export function useAudioRecorder() {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [recording, setRecording] = useState<{ blob: Blob; url: string } | null>(null);

  useEffect(() => {
    if (!isRecording) return;
    const startedAt = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    if (recording) return () => URL.revokeObjectURL(recording.url);
    return undefined;
  }, [recording]);

  // Leaving the view mid-recording releases the microphone
  useEffect(() => () => recorderRef.current?.stop(), []);

  const start = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = audioTypes.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];

    recorder.addEventListener('dataavailable', (event) => chunks.push(event.data));
    recorder.addEventListener('stop', () => {
      for (const track of stream.getTracks()) track.stop();
      recorderRef.current = null;
      setIsRecording(false);
      const blob = new Blob(chunks, { type: recorder.mimeType });
      setRecording({ blob, url: URL.createObjectURL(blob) });
    });

    recorder.start();
    recorderRef.current = recorder;
    setSeconds(0);
    setIsRecording(true);
  };

  const stop = () => recorderRef.current?.stop();

  const discard = () => {
    setRecording(null);
    setSeconds(0);
  };

  return { isRecording, seconds, recording, start, stop, discard };
}
