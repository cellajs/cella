// review:unreviewed

import { useEffect, useRef, useState } from 'react';

// Safari records only mp4
const audioTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

type AudioState = { status: 'ready' | 'recording' | 'error'; recording: null } | { status: 'captured'; recording: { blob: Blob; url: string } };

const releaseMicrophone = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

/** Records the microphone; the status turns `error` when the browser refuses it. */
export function useAudioRecorder() {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const hasLeftRef = useRef(false);
  const [state, setState] = useState<AudioState>({ status: 'ready', recording: null });
  const [seconds, setSeconds] = useState(0);
  const { status, recording } = state;

  useEffect(() => {
    if (status !== 'recording') return;
    const startedAt = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (recording) return () => URL.revokeObjectURL(recording.url);
    return undefined;
  }, [recording]);

  // Leaving the view mid-recording releases the microphone
  useEffect(() => {
    hasLeftRef.current = false;
    return () => {
      hasLeftRef.current = true;
      recorderRef.current?.stop();
    };
  }, []);

  const record = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // While the permission prompt is open the view can close, or a second press can ask again
    if (hasLeftRef.current || recorderRef.current) return releaseMicrophone(stream);

    const mimeType = audioTypes.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];

    recorder.addEventListener('dataavailable', (event) => chunks.push(event.data));
    recorder.addEventListener('stop', () => {
      releaseMicrophone(stream);
      recorderRef.current = null;
      const blob = new Blob(chunks, { type: recorder.mimeType });
      setState({ status: 'captured', recording: { blob, url: URL.createObjectURL(blob) } });
    });

    recorder.start();
    recorderRef.current = recorder;
    setSeconds(0);
    setState({ status: 'recording', recording: null });
  };

  const start = () => record().catch(() => setState({ status: 'error', recording: null }));

  const stop = () => recorderRef.current?.stop();

  const discard = () => {
    setSeconds(0);
    setState({ status: 'ready', recording: null });
  };

  return { ...state, seconds, start, stop, discard };
}
