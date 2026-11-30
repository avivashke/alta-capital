// Cloudflare Prediction-Market Proxy: /api/predictions
// Re-exported from the shared Netlify function so every runtime stays in sync.

export { handlePredictionsRequest, keywordsForSymbol, predictionConsensus } from '../netlify/functions/predictions.mjs';
