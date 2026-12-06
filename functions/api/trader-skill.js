// Cloudflare Pages Function: /api/trader-skill
import { handleTraderSkillRequest } from '../../cloudflare/trader-skill.js';

export async function onRequest(context) {
  return handleTraderSkillRequest(context.request, context.env);
}
