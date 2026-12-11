import {
  AudioModule,
  AudioPlayer,
  AudioRecorder,
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as Speech from 'expo-speech';
import { VoicePersona } from '../types';

const INTERACTIONS_BETA_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

const PERSONA_VOICE_MAP: Record<VoicePersona, { voice: string; style: string }> = {
  poet: {
    voice: 'Charon',
    style: 'soulful poet reciting verse with unhurried lyrical cadence, gentle pauses, and deep warmth',
  },
  storyteller: {
    voice: 'Aoede',
    style: 'captivating audiobook narrator reading aloud with vivid emotion, warmth, and dramatic pacing',
  },
  playful: {
    voice: 'Puck',
    style: 'bright, playful, joyful storyteller full of wonder and delight',
  },
  dramatic: {
    voice: 'Fenrir',
    style: 'resonant, commanding dramatic orator with gravitas and measured pauses',
  },
  educator: {
    voice: 'Kore',
    style: 'enthusiastic, crystal-clear science guide bringing an interactive 3D discovery to life',
  },
};

let activePlayer: AudioPlayer | null = null;
let activeRecorder: AudioRecorder | null = null;
let speakGeneration = 0;

function extractAudioBase64(interaction: any): string | null {
  if (interaction?.output_audio?.data) return interaction.output_audio.data;
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (let j = step.content.length - 1; j >= 0; j--) {
        const c = step.content[j];
        if (c?.type === 'audio' && typeof c.data === 'string') {
          return c.data;
        }
      }
    }
  }
  return null;
}

export async function configurePlaybackAudio() {
  try {
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    });
  } catch {
    // ignore
  }
}

export async function stopAllVoice(): Promise<void> {
  speakGeneration++;
  try {
    await Speech.stop();
  } catch {
    // ignore
  }
  if (activePlayer) {
    const player = activePlayer;
    activePlayer = null;
    try {
      player.pause();
      player.remove();
    } catch {
      // ignore
    }
  }
}

/**
 * Speaks text using expressive Gemini 3.8 TTS (poet/storyteller/guide persona),
 * playing through Expo SDK 58's native `expo-audio` (works even when iPhone Silent Switch is ON).
 * Automatically falls back to OS speech if TTS hits a rate limit or network error.
 */
export async function speakExpressive(params: {
  text: string;
  persona: VoicePersona;
  rate: number;
  pitch: number;
  apiKey: string;
  onStart: () => void;
  onProgress?: (progress: number) => void;
  onEnd: () => void;
}): Promise<void> {
  const { text, persona, rate, pitch, apiKey, onStart, onProgress, onEnd } = params;
  if (!text.trim()) return;

  await stopAllVoice();
  const myGen = speakGeneration;
  onStart();
  onProgress?.(0);

  if (apiKey.trim()) {
    const voiceSpec = PERSONA_VOICE_MAP[persona] || PERSONA_VOICE_MAP.storyteller;

    for (const model of TTS_MODELS) {
      if (myGen !== speakGeneration) return;
      try {
        const res = await fetch(INTERACTIONS_BETA_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey.trim(),
          },
          body: JSON.stringify({
            model,
            input: [
              {
                type: 'user_input',
                content: [
                  {
                    type: 'text',
                    text: text.slice(0, 1200),
                    annotations: [
                      {
                        type: 'speech_metadata',
                        style: voiceSpec.style,
                      },
                    ],
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [{ voice: voiceSpec.voice }],
            },
          }),
        });

        if (!res.ok) {
          if (res.status === 429 || res.status === 503) continue;
          break;
        }

        const data = await res.json();
        const audioBase64 = extractAudioBase64(data);
        if (!audioBase64 || myGen !== speakGeneration) break;

        await configurePlaybackAudio();
        const outFile = new File(Paths.cache, `lp_tts_${myGen}.wav`);
        outFile.write(audioBase64, { encoding: 'base64' });

        if (myGen !== speakGeneration) return;

        const player = createAudioPlayer({ uri: outFile.uri }, { updateInterval: 180 });
        player.volume = 1.0;
        activePlayer = player;

        const sub = player.addListener('playbackStatusUpdate', (status) => {
          if (status.duration > 0 && status.playing) {
            onProgress?.(Math.min(0.99, status.currentTime / status.duration));
          }
          if (status.didJustFinish) {
            sub.remove();
            if (activePlayer === player) activePlayer = null;
            try {
              player.remove();
            } catch {
              // ignore
            }
            onProgress?.(1);
            onEnd();
          }
        });

        player.play();
        return;
      } catch {
        // try next TTS model or fall back to OS speech
      }
    }
  }

  // Graceful fallback to native OS TTS if Gemini TTS is unavailable/rate-limited
  if (myGen !== speakGeneration) return;
  const totalLen = Math.max(1, text.length);
  Speech.speak(text, {
    language: 'en-US',
    rate,
    pitch,
    volume: 1.0,
    useApplicationAudioSession: false,
    onBoundary: (ev: any) => {
      if (typeof ev?.charIndex === 'number') {
        onProgress?.(Math.min(0.99, ev.charIndex / totalLen));
      }
    },
    onDone: () => {
      onProgress?.(1);
      onEnd();
    },
    onStopped: onEnd,
    onError: onEnd,
  });
}

/**
 * Starts recording the user's spoken question (immediately interrupts any playing voice!).
 */
export async function startMicRecording(): Promise<boolean> {
  await stopAllVoice();
  const perm = await requestRecordingPermissionsAsync();
  if (!perm.granted) return false;

  await setAudioModeAsync({
    allowsRecording: true,
    playsInSilentMode: true,
  });

  const recorder = new AudioModule.AudioRecorder(RecordingPresets.HIGH_QUALITY);
  await recorder.prepareToRecordAsync();
  recorder.record();
  activeRecorder = recorder;
  return true;
}

/**
 * Stops recording and returns base64 audio (m4a) ready to send directly to Gemini!
 */
export async function stopMicRecording(): Promise<{ base64: string; mimeType: string } | null> {
  if (!activeRecorder) return null;
  const rec = activeRecorder;
  activeRecorder = null;

  try {
    await rec.stop();
    await configurePlaybackAudio();
    const uri = rec.uri;
    if (!uri) return null;
    const recFile = new File(uri);
    const base64 = await recFile.base64();
    return { base64, mimeType: 'audio/mp4' };
  } catch {
    await configurePlaybackAudio();
    return null;
  }
}
