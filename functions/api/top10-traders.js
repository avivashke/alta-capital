// Cloudflare Pages Function: /api/top10-traders
import { handleTop10TradersRequest } from '../../cloudflare/top10-traders.js';

export async function onRequest(context) {
  return handleTop10TradersRequest(context.request, context.env);
}
