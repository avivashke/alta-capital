// One name for the hard execution model, so measurement, promotion and the UI
// cannot disagree about which engine produced a number.
//
// STRICT  — signal on bar close, fill at the NEXT bar's open, gap-through stops,
//           spread, slippage, per-venue commissions, funding/swap.
// NAIVE   — signal and fill in the same bar. Kept only to show the difference.

export const EXECUTION_MODEL_STRICT = 'strict-next-bar';
export const EXECUTION_MODEL_NAIVE = 'same-bar-close';

export const EXECUTION_MODEL_LABEL = Object.freeze({
  [EXECUTION_MODEL_STRICT]: 'מילוי בנר הבא · עמלות ומימון לפי זירה',
  [EXECUTION_MODEL_NAIVE]: 'מנוע נאיבי — מילוי באותו נר (אסור לקידום)',
});

export function isStrictExecution(model) {
  return model === EXECUTION_MODEL_STRICT;
}
