import { ScannedPage3D, SceneAction, TutorMessage } from '../types';

const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const MODEL_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'];

export function getBackendBaseUrl(): string {
  return (process.env.EXPO_PUBLIC_API_BASE_URL || '').trim().replace(/\/$/, '');
}

async function callWithFallback(bodyBuilder: (model: string) => Record<string, any>, apiKey: string) {
  let lastError = 'Gemini API request failed';
  for (const model of MODEL_CHAIN) {
    const res = await fetch(INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify(bodyBuilder(model)),
    });
    const data = await res.json();
    if (res.ok) return data;
    lastError = data?.error?.message || `Gemini API error (${res.status})`;
    if (res.status !== 429 && res.status !== 503) {
      throw new Error(lastError);
    }
  }
  throw new Error(lastError);
}

function extractOutputText(interaction: any): string {
  if (typeof interaction?.output_text === 'string') return interaction.output_text;
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const texts = step.content
        .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
        .map((c: any) => c.text);
      if (texts.length > 0) return texts.join('');
    }
  }
  return '';
}

export interface AutoDetectResult {
  detected: boolean;
  hint?: string;
  page?: ScannedPage3D;
}

export async function autoDetectPageTo3D(
  imageBase64: string,
  photoUri: string,
  apiKey: string
): Promise<AutoDetectResult> {
  const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');

  const prompt = `You are the live automatic vision + 3D engine for LivingPage 3D.
The user is holding their phone camera up — completely automatic.

Step 1: Is there a visible printed book page, textbook diagram, poem, storybook illustration, notebook sketch, or drawing in frame?
- If NO (blank desk, floor, ceiling, face, dark/blurry frame): set "detected": false, give a 3-5 word "hint" like "Point at a book page", and leave parts empty.
- If YES: set "detected": true and immediately craft a richly detailed, recognizable, interactive 3D sculpture of the subject on that page for Three.js!

Rules when detected is true:
1. Break the subject into 3 to 5 clean, cohesive, museum-grade interactive "parts" (never cluttered or messy).
2. Build each part from 2 to 5 harmonious, well-proportioned 3D shapes:
   - Supported types: "sphere", "box", "cylinder", "cone", "torus", "capsule", "ring", "octahedron", "dodecahedron", and "tube" (for smooth curved organic geometry — when using "tube", provide 3-5 3D control points in "points" and optional "radius" like 0.08).
   - Keep everything cleanly connected, balanced, and centered around x: 0, y: 1.2, z: 0 (bounds x: [-1.3, 1.3], y: [0.25, 2.3], z: [-1.3, 1.3]).
   - Use bright, crisp, curated color palettes (avoid muddy browns/greys; use luminous accents and emissive glow where fitting).
   - Give each part an "explodeOffset" [dx, dy, dz] and an "animation": "none" | "pulse" | "float" | "spin" | "orbit" | "bob".
   - Set "preferredVisual": "artpop" ALWAYS when the scanned page is a **poetry book, poem, novel, fiction chapter, essay, or painted storybook page** — so it lifts off the paper as a gorgeous floating 3D hardcover book displaying the exact scanned page with rising golden stardust!
   - Set "preferredVisual": "model3d" ONLY for diagrams, science illustrations, anatomy, planets, machines, or distinct physical objects.
   - Set "vrWorldTheme" to match the book's atmosphere:
     * "twilight_forest" for poetry, nature, folklore, or outdoor stories
     * "candlelit_library" for novels, literature, history, or philosophy
     * "enchanted_meadow" for kids' picture books or fantasy
     * "cosmos" for science, math, space, anatomy, or tech diagrams
3. Design an interactive AR "simulation" tailored to THIS subject:
   - "speedLabel": 1-2 word speed label (e.g. "Tempo", "Heart Rate", "Orbit Speed", "Breeze").
   - "intensityLabel": 1-2 word intensity label (e.g. "Glow", "Pressure", "Stardust", "Energy").
   - "actionLabel": exciting 1-2 word trigger button (e.g. "Glow!", "Erupt!", "Sprint Beat", "Sparkle!").
   - "particleStyle": "rise" | "burst" | "flow" | "orbit" | "sparkle".
   - "particleColor": vivid hex color (warm gold #fbbf24 for poetry/novels!).
4. FAST EXPRESSIVE VOICE PERFORMANCE + SYNCED 3D CHOREOGRAPHY ("storyBeats", "summary", "voicePersona", "voiceRate", "voicePitch"):
   - DO NOT give a dry meta-explanation ("This page shows..."). READ THE ACTUAL PAGE ALOUD in-character!
   - If the page is **poetry or lyrical verse**, you MUST set "voicePersona": "poet" (rate 0.84, pitch 0.94) and "preferredVisual": "artpop", and recite the actual poem printed on the page word-for-word with natural poetic rhythm and pauses!
   - If the page is a **novel or literature book**, set "preferredVisual": "artpop" and "voicePersona": "storyteller" (or "poet" if it is poetic prose) and read the actual passage aloud with warmth and immersion!
   - Keep it punchy and fast to speak (~30 to 55 words total) broken into **3 to 4 synced "storyBeats"** so the 3D AR scene transforms live as the voice speaks:
     * **Poetry** ("poet", rate 0.84, pitch 0.94): Recite the key stanza(s) word-for-word with lyrical rhythm.
     * **Novel / Fiction** ("storyteller", rate 0.92, pitch 1.0): Read the vivid core lines aloud dramatically.
     * **Kids' Book** ("playful", rate 0.96, pitch 1.08): Read aloud with bright wonder.
     * **History / Speech** ("dramatic", rate 0.9, pitch 0.95): Deliver with gravitas.
     * **Science / Diagram** ("educator", rate 1.0, pitch 1.0): Bring the diagram to life step-by-step.
   - For each beat in "storyBeats":
     * "text": 1-2 short spoken lines for that moment.
     * "focusPartId": exact id of a part from "parts" to spotlight & rotate toward during this beat (or null).
     * "moodColor": vivid hex color that shifts the 3D lighting & particles as the mood evolves across beats!
     * "exploded": true on a beat that reveals inside parts, false otherwise.
     * "triggerBurst": true on the most dramatic/climax beat to fire a live 3D particle shockwave!
   - Put the joined spoken text of all beats into "summary".
5. Include 3 short follow-up questions tailored to THIS page.

Return strictly valid JSON matching the schema.`;

  const pageSchema = {
    type: 'object',
    properties: {
      detected: { type: 'boolean' },
      hint: { type: 'string' },
      title: { type: 'string' },
      subtitle: { type: 'string' },
      mode: { type: 'string', enum: ['educational', 'story'] },
      preferredVisual: { type: 'string', enum: ['model3d', 'artpop'] },
      vrWorldTheme: {
        type: 'string',
        enum: ['twilight_forest', 'cosmos', 'candlelit_library', 'enchanted_meadow'],
      },
      voicePersona: {
        type: 'string',
        enum: ['poet', 'storyteller', 'educator', 'dramatic', 'playful'],
      },
      voiceRate: { type: 'number' },
      voicePitch: { type: 'number' },
      summary: { type: 'string' },
      storyBeats: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            focusPartId: { type: ['string', 'null'] },
            moodColor: { type: 'string' },
            exploded: { type: 'boolean' },
            triggerBurst: { type: 'boolean' },
          },
          required: ['text', 'focusPartId', 'moodColor', 'exploded', 'triggerBurst'],
        },
      },
      accentColor: { type: 'string' },
      simulation: {
        type: 'object',
        properties: {
          speedLabel: { type: 'string' },
          intensityLabel: { type: 'string' },
          actionLabel: { type: 'string' },
          particleStyle: { type: 'string', enum: ['rise', 'burst', 'flow', 'orbit', 'sparkle'] },
          particleColor: { type: 'string' },
        },
        required: ['speedLabel', 'intensityLabel', 'actionLabel', 'particleStyle', 'particleColor'],
      },
      parts: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            shortRole: { type: 'string' },
            explanation: { type: 'string' },
            funFact: { type: 'string' },
            explodeOffset: { type: 'array', items: { type: 'number' } },
            animation: { type: 'string', enum: ['none', 'pulse', 'float', 'spin', 'orbit', 'bob'] },
            shapes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: ['sphere', 'box', 'cylinder', 'cone', 'torus', 'capsule', 'tube', 'ring', 'octahedron', 'dodecahedron'],
                  },
                  pos: { type: 'array', items: { type: 'number' } },
                  scale: { type: 'array', items: { type: 'number' } },
                  rot: { type: 'array', items: { type: 'number' } },
                  color: { type: 'string' },
                  emissive: { type: 'string' },
                  emissiveIntensity: { type: 'number' },
                  roughness: { type: 'number' },
                  metalness: { type: 'number' },
                  opacity: { type: 'number' },
                  points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
                  radius: { type: 'number' },
                },
                required: ['type', 'pos', 'scale', 'rot', 'color'],
              },
            },
          },
          required: ['id', 'name', 'shortRole', 'explanation', 'funFact', 'explodeOffset', 'animation', 'shapes'],
        },
      },
      suggestedQuestions: { type: 'array', items: { type: 'string' } },
    },
    required: ['detected', 'hint'],
  };

  const backend = getBackendBaseUrl();
  let parsed: any;
  if (backend) {
    const res = await fetch(`${backend}/api/analyze-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: cleanBase64, prompt, schema: pageSchema }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error || `Backend error (${res.status})`);
    parsed = json.parsed || {};
  } else {
    const data = await callWithFallback(
      (model) => ({
        model,
        input: [
          {
            type: 'user_input',
            content: [
              { type: 'text', text: prompt },
              { type: 'image', data: cleanBase64, mime_type: 'image/jpeg' },
            ],
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: pageSchema,
        },
      }),
      apiKey
    );
    parsed = JSON.parse(extractOutputText(data) || '{}');
  }
  if (!parsed.detected) {
    return { detected: false, hint: parsed.hint || 'Point at any book page or drawing' };
  }

  return {
    detected: true,
    page: {
      id: `page_${Date.now()}`,
      savedAt: Date.now(),
      title: parsed.title || 'Living Page',
      subtitle: parsed.subtitle || '3D Scene',
      mode: parsed.mode || 'educational',
      preferredVisual:
        parsed.voicePersona === 'poet' || parsed.voicePersona === 'storyteller'
          ? 'artpop'
          : parsed.preferredVisual || 'model3d',
      vrWorldTheme:
        parsed.vrWorldTheme ||
        (parsed.voicePersona === 'poet'
          ? 'twilight_forest'
          : parsed.voicePersona === 'storyteller' || parsed.voicePersona === 'dramatic'
          ? 'candlelit_library'
          : parsed.voicePersona === 'playful'
          ? 'enchanted_meadow'
          : 'cosmos'),
      voicePersona: parsed.voicePersona || 'storyteller',
      voiceRate: typeof parsed.voiceRate === 'number' ? Math.max(0.7, Math.min(1.2, parsed.voiceRate)) : 0.94,
      voicePitch: typeof parsed.voicePitch === 'number' ? Math.max(0.8, Math.min(1.2, parsed.voicePitch)) : 1.0,
      summary:
        parsed.summary ||
        (Array.isArray(parsed.storyBeats) ? parsed.storyBeats.map((b: any) => b.text).join(' ') : '') ||
        'Your page is now live in 3D.',
      storyBeats: Array.isArray(parsed.storyBeats) && parsed.storyBeats.length > 0
        ? parsed.storyBeats
        : [
            {
              text: parsed.summary || 'Your page is now live in 3D.',
              focusPartId: parsed.parts?.[0]?.id || null,
              moodColor: parsed.accentColor || '#38bdf8',
              exploded: false,
              triggerBurst: true,
            },
          ],
      accentColor: parsed.accentColor || '#38bdf8',
      simulation: parsed.simulation || {
        speedLabel: 'Speed',
        intensityLabel: 'Energy',
        actionLabel: 'Simulate!',
        particleStyle: 'sparkle',
        particleColor: parsed.accentColor || '#38bdf8',
      },
      parts: parsed.parts || [],
      suggestedQuestions: parsed.suggestedQuestions || [],
      photoUri,
    },
  };
}

export interface TutorReply {
  transcript?: string;
  answer: string;
  highlightPartId: string | null;
  sceneAction: SceneAction;
  triggerAction?: boolean;
}

export async function askPageTutor(
  question: string,
  page: ScannedPage3D,
  history: TutorMessage[],
  apiKey: string
): Promise<TutorReply> {
  const partList = page.parts
    .map((p) => `- id: "${p.id}", name: "${p.name}" (${p.shortRole})`)
    .join('\n');

  const prompt = `You are performing as a "${page.voicePersona}" voice inside a 3D Living Book mobile app.
Stay in that exact persona (if "poet", speak with lyrical warmth; if "storyteller", stay in-story; if "playful", be joyful; if "dramatic", be resonant; if "educator", be vivid and clear).
Page Title: ${page.title}
Page Reading: ${page.summary}
3D parts:
${partList}

Recent conversation:
${history.slice(-6).map((m) => `${m.role}: ${m.text}`).join('\n')}

User asks: "${question}"

Reply in 2-3 expressive spoken sentences. If referring to a part, set highlightPartId to its exact id. Set sceneAction to "explode", "assemble", or "none", and set triggerAction: true if the user asks to trigger the simulation action (${page.simulation.actionLabel}).`;

  const data = await callWithFallback(
    (model) => ({
      model,
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            answer: { type: 'string' },
            highlightPartId: { type: ['string', 'null'] },
            sceneAction: { type: 'string', enum: ['none', 'explode', 'assemble'] },
            triggerAction: { type: 'boolean' },
          },
          required: ['answer', 'highlightPartId', 'sceneAction', 'triggerAction'],
        },
      },
    }),
    apiKey
  );

  return JSON.parse(extractOutputText(data) || '{}');
}

/**
 * Accepts the user's spoken audio question (recorded via mic) and answers in-character
 * while returning what the user said + any 3D AR actions to execute!
 */
export async function askPageTutorWithAudio(
  audioBase64: string,
  mimeType: string,
  page: ScannedPage3D,
  history: TutorMessage[],
  apiKey: string
): Promise<TutorReply> {
  const partList = page.parts
    .map((p) => `- id: "${p.id}", name: "${p.name}" (${p.shortRole})`)
    .join('\n');

  const prompt = `You are performing as a "${page.voicePersona}" voice inside a 3D Living Book mobile app.
Listen to the user's spoken audio question about this page:
Title: ${page.title}
Page Reading: ${page.summary}
3D parts:
${partList}

Recent conversation:
${history.slice(-4).map((m) => `${m.role}: ${m.text}`).join('\n')}

Transcribe what the user asked into "transcript", then reply in 2-3 expressive spoken sentences matching your "${page.voicePersona}" persona in "answer".
If referring to a specific 3D part, set highlightPartId to its exact id. Set sceneAction ("none" | "explode" | "assemble") and triggerAction (true if they asked to trigger "${page.simulation.actionLabel}").`;

  const data = await callWithFallback(
    (model) => ({
      model,
      input: [
        {
          type: 'user_input',
          content: [
            { type: 'text', text: prompt },
            { type: 'audio', data: audioBase64, mime_type: mimeType },
          ],
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            transcript: { type: 'string' },
            answer: { type: 'string' },
            highlightPartId: { type: ['string', 'null'] },
            sceneAction: { type: 'string', enum: ['none', 'explode', 'assemble'] },
            triggerAction: { type: 'boolean' },
          },
          required: ['transcript', 'answer', 'highlightPartId', 'sceneAction', 'triggerAction'],
        },
      },
    }),
    apiKey
  );

  return JSON.parse(extractOutputText(data) || '{}');
}
