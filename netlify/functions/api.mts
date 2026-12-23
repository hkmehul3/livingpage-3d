import type { Config, Context } from '@netlify/functions';
import { handleApiRequest } from '../../backend/core.mjs';

export default async (req: Request, _context: Context) => {
  const url = new URL(req.url);
  const apiKey = (globalThis as any).Netlify?.env?.get('GEMINI_API_KEY') || process.env.GEMINI_API_KEY || '';

  try {
    const body = req.method === 'POST' ? await req.json() : null;
    const result = await handleApiRequest(url.pathname, req.method, body, apiKey);
    return Response.json(result.json, { status: result.status });
  } catch (err: any) {
    return Response.json(
      { error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
};

export const config: Config = {
  path: '/api/*',
  method: ['GET', 'POST'],
};
