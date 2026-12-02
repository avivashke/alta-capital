// Cloudflare Pages Function: /api/broker-bridge
import { handleBrokerBridgeRequest } from '../../cloudflare/broker-bridge.js';

export async function onRequest(context) {
  return handleBrokerBridgeRequest(context.request, context.env);
}
