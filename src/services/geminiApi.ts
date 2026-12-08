import { ScannedPage3D, SceneAction, TutorMessage } from '../types';

const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const MODEL_CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'];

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
    // Only fail over to next model on rate-limit / quota (429) or overload (503)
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

/**
 * Automatically inspects a live camera frame with Gemini 4 Hydrogen.
 * Returns { detected: false } if there's no book page/drawing in view yet,
 * or { detected: true, page } with a custom interactive 3D model blueprint the instant one appears.
 */
export async function autoDetectPageTo3D(
  imageBase64: string,
  photoUri: string,
  apiKey: string
): Promise<AutoDetectResult> {
  const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');

  const prompt = `You are the live automatic vision + 3D engine for LivingPage 3D.
The user is holding their phone camera up — NO shutter button, completely automatic.

Step 1: Look at this live camera frame. Is there a visible printed book page, textbook diagram, storybook illustration, notebook sketch, or drawing in frame?
- If NO (just a blank desk, floor, ceiling, face, dark/blurry frame, or no page/drawing): set "detected": false, give a 3-5 word "hint" like "Point at a book page", and leave parts empty.
- If YES: set "detected": true and immediately design a recognizable, vivid, interactive 3D model of the main drawing/subject on that page to rise off the paper in Three.js!

Rules when detected is true:
1. Break the main subject on the page into 3 to 6 named interactive "parts".
2. Compose each part from 1 to 5 crisp 3D primitives ("sphere", "box", "cylinder", "cone", "torus", "capsule") in a unified coordinate space:
   - Centered around x: 0, y: 1.2, z: 0 (bounds roughly x: [-1.3, 1.3], y: [0.2, 2.3], z: [-1.3, 1.3]).
   - Use accurate vivid hex colors, optional emissive glow, and opacity < 1 for glass/water/membranes.
   - Give each part an "explodeOffset" [dx, dy, dz] and an "animation": "none" | "pulse" | "float" | "spin" | "orbit" | "bob".
3. Design an interactive AR "simulation" tailored to THIS subject:
   - "speedLabel": short 1-2 word label for animation speed (e.g. "Heart Rate", "Orbit Speed", "Wind Speed", "RPM").
   - "intensityLabel": short 1-2 word label for energy/particle force (e.g. "Pressure", "Sunlight", "Voltage", "Magic").
   - "actionLabel": exciting 1-2 word trigger button (e.g. "Erupt!", "Sprint Beat", "Photosynthesize", "Ignite", "Jump!").
   - "particleStyle": "rise" (ash/bubbles/heat), "burst" (explosions/pollen/sparks), "flow" (blood/electricity/water), "orbit" (electrons/moons/fireflies), or "sparkle" (story magic).
   - "particleColor": vivid hex color for the live 3D particles.
4. VOICE PERFORMANCE ("summary", "voicePersona", "voiceRate", "voicePitch"):
   - DO NOT give a dry meta-explanation like "This page shows a poem about..." or "This is a picture of...".
   - Instead, **READ THE ACTUAL PAGE ALOUD** and BECOME the voice that matches the page's genre:
     * **Poetry** ("voicePersona": "poet", voiceRate: 0.82, voicePitch: 0.94): Recite the actual poem printed on the page word-for-word with natural pauses (use commas, ellipses, and line breaks for rhythmic cadence) like a soulful poet performing on stage!
     * **Fiction / Storybook** ("voicePersona": "storyteller", voiceRate: 0.92, voicePitch: 1.0): Read the actual story passage on the page aloud with warmth, drama, and immersion like an audiobook narrator!
     * **Children's Picture Book** ("voicePersona": "playful", voiceRate: 0.95, voicePitch: 1.08): Read the page aloud with wonder and playfulness!
     * **History / Speech / Philosophy** ("voicePersona": "dramatic", voiceRate: 0.88, voicePitch: 0.95): Deliver the text with gravitas and presence!
     * **Science / Textbook Diagram** ("voicePersona": "educator", voiceRate: 1.0, voicePitch: 1.0): Read the key heading/text and bring the live 3D simulation to life enthusiastically!
   - Put this full spoken performance in "summary" (if the page has lots of text, read the opening 4-8 lines or full stanza clearly).
5. Also include 3 curious follow-up questions tailored strictly to THIS page.

Return strictly valid JSON matching the schema.`;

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
        schema: {
          type: 'object',
          properties: {
            detected: { type: 'boolean' },
            hint: { type: 'string' },
            title: { type: 'string' },
            subtitle: { type: 'string' },
            mode: { type: 'string', enum: ['educational', 'story'] },
            voicePersona: {
              type: 'string',
              enum: ['poet', 'storyteller', 'educator', 'dramatic', 'playful'],
            },
            voiceRate: { type: 'number' },
            voicePitch: { type: 'number' },
            summary: { type: 'string' },
            accentColor: { type: 'string' },
            simulation: {
              type: 'object',
              properties: {
                speedLabel: { type: 'string' },
                intensityLabel: { type: 'string' },
                actionLabel: { type: 'string' },
                particleStyle: {
                  type: 'string',
                  enum: ['rise', 'burst', 'flow', 'orbit', 'sparkle'],
                },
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
                  animation: {
                    type: 'string',
                    enum: ['none', 'pulse', 'float', 'spin', 'orbit', 'bob'],
                  },
                  shapes: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        type: {
                          type: 'string',
                          enum: ['sphere', 'box', 'cylinder', 'cone', 'torus', 'capsule'],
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
                      },
                      required: ['type', 'pos', 'scale', 'rot', 'color'],
                    },
                  },
                },
                required: [
                  'id',
                  'name',
                  'shortRole',
                  'explanation',
                  'funFact',
                  'explodeOffset',
                  'animation',
                  'shapes',
                ],
              },
            },
            suggestedQuestions: { type: 'array', items: { type: 'string' } },
          },
          required: ['detected', 'hint'],
        },
      },
    }),
    apiKey
  );

  const parsed = JSON.parse(extractOutputText(data) || '{}');
  if (!parsed.detected) {
    return { detected: false, hint: parsed.hint || 'Point at any book page or drawing' };
  }

  return {
    detected: true,
    page: {
      title: parsed.title || 'Living Page',
      subtitle: parsed.subtitle || '3D Scene',
      mode: parsed.mode || 'educational',
      voicePersona: parsed.voicePersona || 'storyteller',
      voiceRate: typeof parsed.voiceRate === 'number' ? Math.max(0.7, Math.min(1.2, parsed.voiceRate)) : 0.92,
      voicePitch: typeof parsed.voicePitch === 'number' ? Math.max(0.8, Math.min(1.2, parsed.voicePitch)) : 1.0,
      summary: parsed.summary || 'Your page is now live in 3D.',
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

export async function askPageTutor(
  question: string,
  page: ScannedPage3D,
  history: TutorMessage[],
  apiKey: string
): Promise<{ answer: string; highlightPartId: string | null; sceneAction: SceneAction }> {
  const partList = page.parts
    .map((p) => `- id: "${p.id}", name: "${p.name}" (${p.shortRole})`)
    .join('\n');

  const prompt = `You are performing as a "${page.voicePersona}" voice inside a 3D Living Book mobile app.
Stay in that exact persona and tone (if "poet", reply with lyrical warmth and poetic sensibility; if "storyteller", speak vividly in-story; if "playful", be joyful; if "dramatic", be resonant; if "educator", be clear and exciting).
The user pointed their phone at this page:
Title: ${page.title}
Page Reading: ${page.summary}
3D parts on screen:
${partList}

Recent conversation:
${history.slice(-6).map((m) => `${m.role}: ${m.text}`).join('\n')}

User asks: "${question}"

Reply in 2-3 expressive spoken sentences matching your "${page.voicePersona}" persona. If your answer refers to a specific part, set highlightPartId to its exact id (otherwise null). Optionally set sceneAction to "explode", "assemble", or "none".`;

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
          },
          required: ['answer', 'highlightPartId', 'sceneAction'],
        },
      },
    }),
    apiKey
  );

  return JSON.parse(extractOutputText(data) || '{}');
}
