/**
 * Shared Production Backend Core for LivingPage 3D.
 * Used identically by both Netlify Functions (`netlify/functions/api.mts`)
 * and the local Wi-Fi dev server (`backend/dev-server.mjs`).
 *
 * Keeps GEMINI_API_KEY strictly on the server, caches scanned book pages,
 * and mints short-lived ephemeral tokens for Gemini 3.8 Live WebSockets.
 */

const INTERACTIONS_V1 = 'https://generativelanguage.googleapis.com/v1/interactions';
const INTERACTIONS_BETA = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const AUTH_TOKENS_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';

const VISION_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];

// Shared in-memory book-page cache (keyed by fast image fingerprint -> instant replay, 0 quota)
const pageCache = new Map();
const MAX_CACHE = 200;

function fingerprintImage(base64) {
  const clean = base64.replace(/^data:[^;]+;base64,/, '');
  // Sample 16 slices across the payload for a fast, deterministic fingerprint
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(clean.length / 256));
  for (let i = 0; i < clean.length; i += step) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `pg_${clean.length}_${(hash >>> 0).toString(36)}`;
}

function extractText(interaction) {
  if (typeof interaction?.output_text === 'string') return interaction.output_text;
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const texts = step.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text);
      if (texts.length > 0) return texts.join('');
    }
  }
  return '';
}

function extractAudio(interaction) {
  if (interaction?.output_audio?.data) return interaction.output_audio.data;
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (let j = step.content.length - 1; j >= 0; j--) {
        if (step.content[j]?.type === 'audio' && typeof step.content[j].data === 'string') {
          return step.content[j].data;
        }
      }
    }
  }
  return null;
}

async function callModelsWithFallback(url, models, bodyBuilder, apiKey) {
  let lastError = 'Gemini API request failed';
  for (const model of models) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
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

export async function handleApiRequest(pathname, method, body, apiKey) {
  if (pathname === '/api/health' && method === 'GET') {
    return {
      status: 200,
      json: {
        ok: true,
        hasKey: Boolean(apiKey),
        cachedPages: pageCache.size,
        models: {
          vision: VISION_MODELS[0],
          live: 'gemini-3.8-live',
          tts: TTS_MODELS[0],
        },
      },
    };
  }

  if (!apiKey) {
    return {
      status: 500,
      json: { error: 'Server GEMINI_API_KEY is not configured.' },
    };
  }

  // 1. POST /api/analyze-page (with shared page cache!)
  if (pathname === '/api/analyze-page' && method === 'POST') {
    const { imageBase64, prompt, schema } = body || {};
    if (!imageBase64) return { status: 400, json: { error: 'Missing imageBase64' } };

    const key = fingerprintImage(imageBase64);
    if (pageCache.has(key)) {
      return { status: 200, json: { ok: true, cached: true, parsed: pageCache.get(key) } };
    }

    const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
    const data = await callModelsWithFallback(
      INTERACTIONS_V1,
      VISION_MODELS,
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
          schema,
        },
      }),
      apiKey
    );

    const parsed = JSON.parse(extractText(data) || '{}');
    if (parsed.detected) {
      if (pageCache.size >= MAX_CACHE) {
        const oldest = pageCache.keys().next().value;
        pageCache.delete(oldest);
      }
      pageCache.set(key, parsed);
    }
    return { status: 200, json: { ok: true, cached: false, parsed } };
  }

  // 2. POST /api/ask-tutor (text or recorded audio Q&A)
  if (pathname === '/api/ask-tutor' && method === 'POST') {
    const { prompt, audioBase64, mimeType = 'audio/mp4', schema } = body || {};
    if (!prompt) return { status: 400, json: { error: 'Missing prompt' } };

    const input = audioBase64
      ? [
          {
            type: 'user_input',
            content: [
              { type: 'text', text: prompt },
              { type: 'audio', data: audioBase64, mime_type: mimeType },
            ],
          },
        ]
      : prompt;

    const data = await callModelsWithFallback(
      INTERACTIONS_V1,
      VISION_MODELS,
      (model) => ({
        model,
        input,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      }),
      apiKey
    );

    const parsed = JSON.parse(extractText(data) || '{}');
    return { status: 200, json: { ok: true, parsed } };
  }

  // 3. POST /api/tts (Gemini 3.8 expressive TTS)
  if (pathname === '/api/tts' && method === 'POST') {
    const { text, voice = 'Aoede', style = 'warm expressive narrator' } = body || {};
    if (!text) return { status: 400, json: { error: 'Missing text' } };

    const data = await callModelsWithFallback(
      INTERACTIONS_BETA,
      TTS_MODELS,
      (model) => ({
        model,
        input: [
          {
            type: 'user_input',
            content: [
              {
                type: 'text',
                text: text.slice(0, 1200),
                annotations: [{ type: 'speech_metadata', style }],
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice }] },
      }),
      apiKey
    );

    const audioBase64 = extractAudio(data);
    if (!audioBase64) return { status: 502, json: { error: 'No audio returned' } };
    return { status: 200, json: { ok: true, audioBase64 } };
  }

  // 4. POST /api/live-token (Short-lived ephemeral token for Gemini 3.8 Live WebSocket!)
  if (pathname === '/api/live-token' && method === 'POST') {
    const now = Date.now();
    const res = await fetch(AUTH_TOKENS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(now + 2 * 60 * 1000).toISOString(),
      }),
    });

    const data = await res.json();
    if (!res.ok || !data?.name) {
      return {
        status: res.status || 500,
        json: { error: data?.error?.message || 'Could not mint Gemini Live ephemeral token' },
      };
    }

    return {
      status: 200,
      json: {
        ok: true,
        token: data.name,
        model: 'models/gemini-3.8-live',
      },
    };
  }

  return { status: 404, json: { error: `Unknown endpoint: ${pathname}` } };
}
