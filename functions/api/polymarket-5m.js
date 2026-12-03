// Cloudflare Pages Function: /api/polymarket-5m
import { handlePolymarket5mRequest } from '../../cloudflare/polymarket-5m.js';

export async function onRequest(context) {
  return handlePolymarket5mRequest(context.request, context.env);
}
