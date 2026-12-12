import { File, Paths } from 'expo-file-system';
import { ScannedPage3D } from '../types';

const INTERACTIONS_BETA_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';

function extractVideoBase64(interaction: any): string | null {
  if (interaction?.output_video?.data) return interaction.output_video.data;
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (let j = step.content.length - 1; j >= 0; j--) {
        const c = step.content[j];
        if (c?.type === 'video' && typeof c.data === 'string') {
          return c.data;
        }
      }
    }
  }
  return null;
}

/**
 * Turns a scanned book page illustration into a short animated film using
 * Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`) and caches the MP4 locally.
 */
export async function generatePageShortFilm(
  page: ScannedPage3D,
  apiKey: string
): Promise<string> {
  if (!apiKey.trim()) {
    throw new Error('Add a Gemini API key first.');
  }
  if (!page.photoUri) {
    throw new Error('No captured page photo available.');
  }

  const photoFile = new File(page.photoUri);
  const photoBase64 = await photoFile.base64();

  const prompt = `Bring this printed book page illustration ("${page.title}") gently to life as a magical short animated film. Preserve the exact illustration style, colors, and characters from the page while adding natural cinematic motion, living atmosphere, and gentle camera depth.`;

  const res = await fetch(INTERACTIONS_BETA_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey.trim(),
    },
    body: JSON.stringify({
      model: 'gemini-omni-1.2-flash',
      input: [
        { type: 'image', data: photoBase64, mime_type: 'image/jpeg' },
        { type: 'text', text: prompt },
      ],
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Omni video error (${res.status})`);
  }

  const videoBase64 = extractVideoBase64(data);
  if (!videoBase64) {
    throw new Error('Video generation returned no video data (may require a paid Gemini API tier or supported region).');
  }

  const outFile = new File(Paths.document, `lp_film_${page.id}.mp4`);
  outFile.write(videoBase64, { encoding: 'base64' });
  return outFile.uri;
}
