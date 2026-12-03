// Cloudflare Pages Function: /api/launch-desk
import { handleLaunchDeskRequest } from '../../cloudflare/launch-desk.js';

export async function onRequest(context) {
  return handleLaunchDeskRequest(context.request, context.env);
}
