// Cloudflare Pages Function: /api/prop-bridge
import { handlePropBridgeRequest } from '../../cloudflare/prop-bridge.js';

export async function onRequest(context) {
  return handlePropBridgeRequest(context.request, context.env);
}
