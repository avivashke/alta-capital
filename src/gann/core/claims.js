// Unified Gann Claim Registry (src/gann/core/claims.js).
// Separates primary W.D. Gann / Jenkins / Gannzilla claims from later interpretations
// and Alta operational hypotheses, with mandatory provenance validation.
import { GANN_CLAIM_SOURCES, GANN_CLAIM_LEVELS, GANN_LAB_CONFIGS } from '../../gann_lab.js';

export { GANN_CLAIM_SOURCES, GANN_CLAIM_LEVELS };

const VALID_LEVELS = new Set(Object.keys(GANN_CLAIM_LEVELS));
const VALID_SOURCES = new Set(Object.keys(GANN_CLAIM_SOURCES));

export function validateClaimProvenance(claim) {
  const errors = [];
  if (!claim || typeof claim !== 'object') return { ok: false, errors: ['claim is not an object'] };
  if (!claim.id) errors.push('missing id');
  if (!claim.family) errors.push('missing family');
  if (!claim.sourceId || !VALID_SOURCES.has(claim.sourceId)) errors.push(`invalid sourceId: ${claim.sourceId}`);
  if (!claim.claimLevel || !VALID_LEVELS.has(claim.claimLevel)) errors.push(`invalid claimLevel: ${claim.claimLevel}`);
  if (!claim.sourceRef || String(claim.sourceRef).trim().length < 4) errors.push('missing sourceRef');
  if (!claim.claim || String(claim.claim).trim().length < 8) errors.push('missing claim text');
  return { ok: errors.length === 0, errors };
}

export function listGannClaims({ family = null, claimLevel = null, sourceId = null } = {}) {
  return (GANN_LAB_CONFIGS || []).filter((c) => {
    if (family && c.family !== family) return false;
    if (claimLevel && c.claimLevel !== claimLevel) return false;
    if (sourceId && c.sourceId !== sourceId) return false;
    return true;
  });
}

export function getGannClaim(id) {
  return (GANN_LAB_CONFIGS || []).find((c) => c.id === id) || null;
}

export function auditAllGannClaims() {
  const all = GANN_LAB_CONFIGS || [];
  const invalid = [];
  const byLevel = {};
  const bySource = {};
  for (const c of all) {
    const v = validateClaimProvenance(c);
    if (!v.ok) invalid.push({ id: c?.id || null, errors: v.errors });
    byLevel[c.claimLevel] = (byLevel[c.claimLevel] || 0) + 1;
    bySource[c.sourceId] = (bySource[c.sourceId] || 0) + 1;
  }
  return { total: all.length, valid: all.length - invalid.length, invalid, byLevel, bySource };
}
