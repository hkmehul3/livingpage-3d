import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { ScannedPage3D, SceneAction } from '../types';

export interface LiveSessionCallbacks {
  onStatus: (status: 'idle' | 'connecting' | 'live' | 'error', detail?: string) => void;
  onTranscript: (role: 'user' | 'tutor', text: string) => void;
  onHighlightPart: (partId: string | null) => void;
  onSceneAction: (action: SceneAction) => void;
  onTriggerBurst: () => void;
}

const LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const LIVE_CONSTRAINED_WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

/**
 * Real-time WebSocket client for Gemini 3.8 Live (`models/gemini-3.8-live`)
 * designed for React Native / Expo SDK 58 with ephemeral token support,
 * live 3D tool calls, and instant barge-in interruption.
 */
export class MobileGeminiLiveClient {
  private ws: WebSocket | null = null;
  private pcmChunks: Uint8Array[] = [];
  private activePlayer: AudioPlayer | null = null;
  private playSeq = 0;

  async connect(
    page: ScannedPage3D,
    apiKey: string,
    apiBaseUrl: string,
    callbacks: LiveSessionCallbacks
  ): Promise<void> {
    this.disconnect();
    callbacks.onStatus('connecting', 'Connecting to Gemini 3.8 Live…');

    try {
      let wsUrl = '';
      if (apiBaseUrl) {
        // Production path: mint a short-lived ephemeral token from our backend
        const res = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/api/live-token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        if (!res.ok || !data.token) {
          throw new Error(data.error || 'Could not obtain Live ephemeral token');
        }
        wsUrl = `${LIVE_CONSTRAINED_WS}?access_token=${encodeURIComponent(data.token)}`;
      } else if (apiKey.trim()) {
        wsUrl = `${LIVE_WS_BASE}?key=${encodeURIComponent(apiKey.trim())}`;
      } else {
        throw new Error('Configure a backend URL or Gemini API key to use Live voice.');
      }

      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const partList = page.parts
        .map((p) => `- ${p.id}: ${p.name} (${p.shortRole})`)
        .join('\n');

      const systemText = `You are performing live in "${page.voicePersona}" persona inside LivingPage 3D, a 3D VR book app.
The user is looking at "${page.title}" (${page.subtitle}).
Page reading: ${page.summary}
Interactive 3D parts:
${partList}

Speak expressively in 2-3 crisp sentences so the user can interrupt you naturally. Call highlight_part, control_3d_view, or trigger_simulation as you talk so the 3D VR scene reacts live!`;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: 'models/gemini-3.8-live',
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName:
                        page.voicePersona === 'poet'
                          ? 'Charon'
                          : page.voicePersona === 'playful'
                          ? 'Puck'
                          : page.voicePersona === 'educator'
                          ? 'Kore'
                          : 'Aoede',
                    },
                  },
                },
              },
              outputAudioTranscription: {},
              inputAudioTranscription: {},
              systemInstruction: { parts: [{ text: systemText }] },
              tools: [
                {
                  functionDeclarations: [
                    {
                      name: 'highlight_part',
                      description: 'Spotlight a 3D part while talking about it.',
                      behavior: 'NON_BLOCKING',
                      parameters: {
                        type: 'OBJECT',
                        properties: { part_id: { type: 'STRING' } },
                        required: ['part_id'],
                      },
                    },
                    {
                      name: 'control_3d_view',
                      description: 'Explode or assemble the 3D model.',
                      behavior: 'NON_BLOCKING',
                      parameters: {
                        type: 'OBJECT',
                        properties: { action: { type: 'STRING', enum: ['explode', 'assemble'] } },
                        required: ['action'],
                      },
                    },
                    {
                      name: 'trigger_simulation',
                      description: 'Fire a live 3D particle burst and shockwave.',
                      behavior: 'NON_BLOCKING',
                      parameters: { type: 'OBJECT', properties: {} },
                    },
                  ],
                },
              ],
            },
          })
        );
      };

      ws.onmessage = async (event) => {
        try {
          const text = typeof event.data === 'string' ? event.data : await blobToText(event.data);
          const msg = JSON.parse(text);

          if (msg.setupComplete) {
            callbacks.onStatus('live', 'Gemini 3.8 Live active — interrupt anytime');
            this.sendText(`Greet the reader in your ${page.voicePersona} voice in 1-2 lines and invite them to explore "${page.title}".`);
            return;
          }

          const sc = msg.serverContent;
          if (sc?.interrupted) {
            this.stopPlayback();
            this.pcmChunks = [];
          }

          if (sc?.modelTurn?.parts) {
            for (const part of sc.modelTurn.parts) {
              if (part.inlineData?.data) {
                this.pcmChunks.push(base64ToBytes(part.inlineData.data));
              }
            }
          }

          if (sc?.outputTranscription?.text) {
            callbacks.onTranscript('tutor', sc.outputTranscription.text);
          }
          if (sc?.inputTranscription?.text) {
            callbacks.onTranscript('user', sc.inputTranscription.text);
          }

          if (sc?.turnComplete && this.pcmChunks.length > 0) {
            const chunks = this.pcmChunks;
            this.pcmChunks = [];
            this.playPcm24k(chunks);
          }

          const calls = msg.toolCall?.functionCalls;
          if (Array.isArray(calls) && calls.length > 0) {
            const responses = calls.map((fc: any) => {
              if (fc.name === 'highlight_part') {
                callbacks.onHighlightPart(fc.args?.part_id || null);
              } else if (fc.name === 'control_3d_view') {
                callbacks.onSceneAction((fc.args?.action as SceneAction) || 'none');
              } else if (fc.name === 'trigger_simulation') {
                callbacks.onTriggerBurst();
              }
              return { id: fc.id, name: fc.name, response: { ok: true } };
            });
            ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        callbacks.onStatus('error', 'Live WebSocket connection error');
      };

      ws.onclose = () => {
        callbacks.onStatus('idle');
      };
    } catch (err: any) {
      this.disconnect();
      callbacks.onStatus('error', err?.message || 'Could not start Live session');
    }
  }

  /** Interrupts current speech immediately and sends a new user turn over the open WebSocket! */
  sendText(text: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.stopPlayback();
    this.pcmChunks = [];
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete: true,
        },
      })
    );
  }

  private async playPcm24k(chunks: Uint8Array[]) {
    this.stopPlayback();
    const mySeq = ++this.playSeq;

    const totalBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    if (totalBytes === 0) return;

    const wav = buildWavFromPcm16(chunks, totalBytes, 24000, 1);
    const b64 = bytesToBase64(wav);

    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const file = new File(Paths.cache, `lp_live_${mySeq}.wav`);
      file.write(b64, { encoding: 'base64' });
      if (mySeq !== this.playSeq) return;

      const player = createAudioPlayer({ uri: file.uri });
      player.volume = 1.0;
      this.activePlayer = player;
      player.play();
    } catch {
      // ignore playback error
    }
  }

  stopPlayback() {
    this.playSeq++;
    if (this.activePlayer) {
      const p = this.activePlayer;
      this.activePlayer = null;
      try {
        p.pause();
        p.remove();
      } catch {
        // ignore
      }
    }
  }

  disconnect() {
    this.stopPlayback();
    this.pcmChunks = [];
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

function buildWavFromPcm16(chunks: Uint8Array[], dataSize: number, sampleRate: number, channels: number): Uint8Array {
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + step)));
  }
  return btoa(bin);
}

function blobToText(data: any): Promise<string> {
  if (typeof data?.text === 'function') return data.text();
  return Promise.resolve('');
}
