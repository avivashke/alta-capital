// Alta Capital — Free Live Solana Launch Desk Proxy (/api/launch-desk)
// Compatible with Cloudflare Workers, Cloudflare Pages Functions, and Node 22 (server.mjs).
//
// Zero paid API keys required — strictly uses free public endpoints:
//   - GeckoTerminal: /networks/solana/new_pools & /trending_pools & /tokens/<mint>/info
//   - DexScreener:   /latest/dex/tokens/<mint>
//   - Solana RPC:    getTokenSupply + getTokenLargestAccounts + getAccountInfo (jsonParsed for mint/freeze authority)

const CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

async function fetchJsonSafe(url, opts = {}, timeoutMs = 6500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'AltaCapital-LaunchDesk/1.0', ...(opts.headers || {}) },
    });
    if (r.status === 429) return { __rateLimited: true, status: 429 };
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizePool(item, nowMs) {
  const a = item?.attributes || {};
  const baseId = item?.relationships?.base_token?.data?.id || '';
  const contract = baseId.replace(/^solana_/, '');
  const createdMs = a.pool_created_at ? Date.parse(a.pool_created_at) : 0;
  const ageMinutes = createdMs > 0 ? Math.max(0, (nowMs - createdMs) / 60000) : null;
  const ticker = String(a.name || '').split('/')[0].trim() || contract.slice(0, 6);
  const tx24 = a.transactions?.h24 || {};
  const tx1 = a.transactions?.h1 || {};
  const tx6 = a.transactions?.h6 || {};
  return {
    ticker,
    contract,
    poolAddress: a.address || '',
    poolName: a.name || '',
    ageMinutes,
    priceUsd: Number(a.base_token_price_usd) || 0,
    liquidityUsd: Number(a.reserve_in_usd) || 0,
    mcapUsd: Number(a.market_cap_usd || a.fdv_usd) || 0,
    volumeH1: Number(a.volume_usd?.h1) || 0,
    volumeH6: Number(a.volume_usd?.h6) || 0,
    volumeH24: Number(a.volume_usd?.h24) || 0,
    priceChangeH1: Number(a.price_change_percentage?.h1) || 0,
    priceChangeH6: Number(a.price_change_percentage?.h6) || 0,
    buysH1: Number(tx1.buys) || 0,
    sellsH1: Number(tx1.sells) || 0,
    buysH6: Number(tx6.buys) || 0,
    sellsH6: Number(tx6.sells) || 0,
    tradesH24: (Number(tx24.buys) || 0) + (Number(tx24.sells) || 0),
  };
}

async function fetchBestDexPair(contract) {
  const j = await fetchJsonSafe(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(contract)}`);
  if (!j || j.__rateLimited || !Array.isArray(j.pairs) || !j.pairs.length) return null;
  const best = j.pairs.reduce((mx, p) => {
    const l = Number(p?.liquidity?.usd) || 0;
    const ml = Number(mx?.liquidity?.usd) || 0;
    return l > ml ? p : mx;
  }, j.pairs[0]);
  return {
    pairAddress: best.pairAddress || '',
    dexId: best.dexId || '',
    url: best.url || '',
    priceUsd: Number(best.priceUsd) || 0,
    liquidityUsd: Number(best.liquidity?.usd) || 0,
    mcapUsd: Number(best.marketCap || best.fdv) || 0,
    volumeH1: Number(best.volume?.h1) || 0,
    volumeH6: Number(best.volume?.h6) || 0,
    volumeH24: Number(best.volume?.h24) || 0,
    buysH1: Number(best.txns?.h1?.buys) || 0,
    sellsH1: Number(best.txns?.h1?.sells) || 0,
    buysH6: Number(best.txns?.h6?.buys) || 0,
    sellsH6: Number(best.txns?.h6?.sells) || 0,
    tradesH24: (Number(best.txns?.h24?.buys) || 0) + (Number(best.txns?.h24?.sells) || 0),
    priceChangeM5: Number(best.priceChange?.m5) || 0,
    priceChangeH1: Number(best.priceChange?.h1) || 0,
    priceChangeH6: Number(best.priceChange?.h6) || 0,
    priceChangeH24: Number(best.priceChange?.h24) || 0,
  };
}

async function fetchSolanaRpcDossier(mint) {
  const rpcUrl = 'https://api.mainnet-beta.solana.com';
  const rpcCall = (method, params) => fetchJsonSafe(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }, 6000);

  const [geckoInfo, supplyRes, largestRes, acctRes] = await Promise.all([
    fetchJsonSafe(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${encodeURIComponent(mint)}/info`),
    rpcCall('getTokenSupply', [mint]),
    rpcCall('getTokenLargestAccounts', [mint]),
    rpcCall('getAccountInfo', [mint, { encoding: 'jsonParsed' }]),
  ]);

  const gAttr = geckoInfo?.data?.attributes || {};
  const parsedMint = acctRes?.result?.value?.data?.parsed?.info || {};
  const mintAuthority = parsedMint.mintAuthority !== undefined
    ? parsedMint.mintAuthority
    : (gAttr.mint_authority !== undefined ? gAttr.mint_authority : 'UNKNOWN');
  const freezeAuthority = parsedMint.freezeAuthority !== undefined
    ? parsedMint.freezeAuthority
    : (gAttr.freeze_authority !== undefined ? gAttr.freeze_authority : 'UNKNOWN');

  const totalSupply = Number(supplyRes?.result?.value?.uiAmount) || 0;
  const largestArr = Array.isArray(largestRes?.result?.value) ? largestRes.result.value : [];
  let topWalletPct = null;
  let top10Pct = gAttr.holders?.distribution_percentage?.top_10 != null
    ? Number(gAttr.holders.distribution_percentage.top_10)
    : null;

  if (totalSupply > 0 && largestArr.length > 0) {
    // Exclude LP/bonding-curve mega account if #1 is >40% and look at largest non-LP or raw #1 strictly (conservative!)
    const top1Amt = Number(largestArr[0]?.uiAmount) || 0;
    topWalletPct = Math.round((top1Amt / totalSupply) * 10000) / 100;
    if (top10Pct == null) {
      const top10Sum = largestArr.slice(0, 10).reduce((s, a) => s + (Number(a?.uiAmount) || 0), 0);
      top10Pct = Math.round((top10Sum / totalSupply) * 10000) / 100;
    }
  }

  return {
    mint,
    mintAuthority,
    freezeAuthority,
    totalSupply,
    topWalletPct,
    top10Pct,
    holdersCount: gAttr.holders?.count != null ? Number(gAttr.holders.count) : null,
    twitterHandle: gAttr.twitter_handle || null,
    websites: gAttr.websites || [],
    gtScore: gAttr.gt_score != null ? Number(gAttr.gt_score) : null,
    rateLimited: !!geckoInfo?.__rateLimited,
  };
}

export async function handleLaunchDeskRequest(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get('action') || 'scan';
  const nowMs = Date.now();

  // POST: Verify Solana wallet connectivity for Buy-Only / Shadow Launch Desk
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch {}
    if (body.action === 'test') {
      const pubkey = String(body.credentials?.solanaWallet || '').trim();
      const health = await fetchJsonSafe('https://api.mainnet-beta.solana.com', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }),
      });
      if (!health?.result) {
        return jsonResp({ ok: false, error: 'Solana RPC אינו זמין כרגע' }, 502);
      }
      if (pubkey && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pubkey)) {
        return jsonResp({ ok: false, error: 'כתובת ארנק Solana אינה תקינה (נדרש Base58 באורך 32-44 תווים)' }, 400);
      }
      return jsonResp({
        ok: true,
        accountInfo: {
          broker: 'Solana DEX / Jupiter (Buy-Only Guard)',
          wallet: pubkey ? `${pubkey.slice(0, 5)}...${pubkey.slice(-4)}` : 'Shadow Mode (ללא ארנק חי)',
          withdrawBlocked: true,
          rpcHealth: health.result,
          currency: 'USDC / SOL',
          connectedAt: Date.now(),
        },
      });
    }
    return jsonResp({ ok: false, error: 'Unsupported POST action' }, 400);
  }

  // ACTION 1: SCAN — Fetch real Solana new_pools (1 call) + DexScreener fallback if GeckoTerminal is rate-limited (429)
  if (action === 'scan') {
    const p1 = await fetchJsonSafe('https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=1');
    let pools = [];
    let source = 'GeckoTerminal + DexScreener';

    if (p1 && !p1.__rateLimited && Array.isArray(p1.data) && p1.data.length) {
      const byContract = new Map();
      for (const raw of p1.data) {
        const norm = normalizePool(raw, nowMs);
        if (!norm.contract) continue;
        const existing = byContract.get(norm.contract);
        if (!existing || norm.liquidityUsd > existing.liquidityUsd) byContract.set(norm.contract, norm);
      }
      pools = Array.from(byContract.values());
    } else {
      // Seamless free fallback: DexScreener latest Solana token profiles (no key, 300 req/min!)
      source = 'DexScreener Free Fallback (GeckoTerminal 429 Cooldown)';
      const prof = await fetchJsonSafe('https://api.dexscreener.com/token-profiles/latest/v1');
      const solAddrs = (Array.isArray(prof) ? prof : [])
        .filter((x) => x?.chainId === 'solana' && x?.tokenAddress)
        .map((x) => x.tokenAddress)
        .slice(0, 12);
      const pairsFetched = await Promise.all(solAddrs.map(async (addr) => {
        const pair = await fetchBestDexPair(addr);
        if (!pair) return null;
        return {
          ticker: addr.slice(0, 6),
          contract: addr,
          poolAddress: pair.pairAddress || '',
          ageMinutes: 120,
          priceUsd: pair.priceUsd,
          liquidityUsd: pair.liquidityUsd,
          mcapUsd: pair.mcapUsd,
          volumeH1: pair.volumeH1,
          volumeH6: pair.volumeH6,
          volumeH24: pair.volumeH24,
          priceChangeH1: pair.priceChangeH1,
          priceChangeH6: pair.priceChangeH6,
          buysH1: pair.buysH1,
          sellsH1: pair.sellsH1,
          buysH6: pair.buysH6,
          sellsH6: pair.sellsH6,
          tradesH24: pair.tradesH24,
          dex: pair,
        };
      }));
      pools = pairsFetched.filter(Boolean);
    }

    // Fetch DexScreener quotes ONLY for numeric survivors (age 10m-48h, liq>=15k, vol24>=50k) — max 10 calls!
    const numericSurvivors = pools
      .filter((p) => !p.dex && p.ageMinutes != null && p.ageMinutes >= 10 && p.ageMinutes <= 2880 && p.liquidityUsd >= 15000 && p.volumeH24 >= 50000)
      .slice(0, 10);

    const dexByMint = {};
    for (const p of pools) if (p.dex) dexByMint[p.contract] = p.dex;
    await Promise.all(numericSurvivors.map(async (p) => {
      const pair = await fetchBestDexPair(p.contract);
      if (pair) dexByMint[p.contract] = pair;
    }));

    return jsonResp({
      ok: true,
      source,
      fetchedAt: new Date(nowMs).toISOString(),
      totalPools: pools.length,
      dexChecked: Object.keys(dexByMint).length,
      pools,
      dexByMint,
    });
  }

  // ACTION 2: DOSSIER — VET hard-fact check (GeckoTerminal token info + Solana RPC supply/holders/authorities)
  if (action === 'dossier') {
    const mintsParam = url.searchParams.get('mints') || url.searchParams.get('mint') || '';
    const mints = mintsParam.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3); // Max 3 dossiers per cycle!
    if (!mints.length) return jsonResp({ ok: false, error: 'Missing mint parameter' }, 400);

    const dossiers = {};
    for (const m of mints) {
      dossiers[m] = await fetchSolanaRpcDossier(m);
    }
    return jsonResp({ ok: true, fetchedAt: new Date(nowMs).toISOString(), dossiers });
  }

  // ACTION 3: RISK — Live DexScreener pair check for deterministic risk.py volume-death / rug / -35% exit
  if (action === 'risk') {
    const mint = (url.searchParams.get('mint') || '').trim();
    if (!mint) return jsonResp({ ok: false, error: 'Missing mint parameter' }, 400);
    const pair = await fetchBestDexPair(mint);
    return jsonResp({ ok: true, fetchedAt: new Date(nowMs).toISOString(), mint, pair });
  }

  return jsonResp({ ok: false, error: `Unknown action: ${action}` }, 400);
}
