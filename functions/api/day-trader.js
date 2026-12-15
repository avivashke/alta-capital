// Cloudflare Pages Function: /api/day-trader
import { handleDayTraderRequest } from '../../cloudflare/day-trader.js';

export async function onRequest(context) {
  return handleDayTraderRequest(context.request, context.env);
}
