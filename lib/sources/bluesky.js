'use strict';
// Bluesky por la API de AT Protocol (app.bsky.feed.searchPosts). Solo lectura.
// Con BLUESKY_HANDLE y BLUESKY_APP_PASSWORD (contraseña de app, no la de la cuenta) busca con sesión en
// bsky.social; sin ellas intenta la API pública, que puede rechazar la búsqueda (401/403).
// No se guarda el autor: la URL usa el DID, no el handle.
const { fetchJson, sleep } = require('../http');

const PUBLIC_API = 'https://public.api.bsky.app/xrpc';
const PDS = 'https://bsky.social/xrpc'; // fijo: las credenciales solo se envían aquí
const HEADERS = { 'User-Agent': 'think4ever-listening', Accept: 'application/json' };

function postUrl(uri) {
  // at://did:plc:xxx/app.bsky.feed.post/rkey
  const m = /^at:\/\/(did:[a-z0-9]+:[A-Za-z0-9._:%-]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9._~-]+)$/.exec(String(uri || ''));
  return m ? `https://bsky.app/profile/${m[1]}/post/${m[2]}` : null;
}

function normalize(post) {
  const text = String(post.record?.text || '').trim();
  const firstLine = text.split('\n')[0];
  const created = post.record?.createdAt || post.indexedAt;
  return {
    source: 'bluesky',
    external_id: post.uri,
    url: postUrl(post.uri),
    community: 'bluesky',
    title: firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine,
    body: text,
    created_at: created ? new Date(created) : null,
    meta: {
      reply: Boolean(post.record?.reply),
      langs: post.record?.langs || [],
      likes: post.likeCount || 0,
      replies: post.replyCount || 0,
    },
  };
}

async function login(env) {
  const identifier = String(env.BLUESKY_HANDLE || '').trim();
  const password = String(env.BLUESKY_APP_PASSWORD || '').trim();
  if (!identifier || !password) return null;
  const s = await fetchJson(`${PDS}/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  return s.accessJwt || null;
}

function buildSearchUrls(cfg, since, base = PUBLIC_API) {
  const sinceIso = (since || new Date(Date.now() - 36 * 3600e3)).toISOString();
  const lang = cfg.lang ? `&lang=${encodeURIComponent(cfg.lang)}` : '';
  return (cfg.queries || []).map((q) => ({
    q,
    url: `${base}/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&sort=latest&limit=100&since=${encodeURIComponent(sinceIso)}${lang}`,
  }));
}

async function fetchBluesky(cfg = {}, { since, env = process.env, log = () => {} } = {}) {
  let token = null;
  try {
    token = await login(env);
  } catch (e) {
    log(`bluesky: no se pudo iniciar sesión (${e.message}); se intenta la API pública`);
  }
  const base = token ? PDS : PUBLIC_API;
  const headers = token ? { ...HEADERS, Authorization: `Bearer ${token}` } : HEADERS;
  const out = new Map();
  for (const r of buildSearchUrls(cfg, since, base)) {
    try {
      const data = await fetchJson(r.url, { headers });
      for (const p of data.posts || []) {
        const item = normalize(p);
        if (!item.url || !item.body) continue;
        if (cfg.skip_replies && item.meta.reply) continue;
        out.set(item.external_id, item);
      }
    } catch (e) {
      log(`bluesky "${r.q}": ${e.message}`);
      if (!token && /HTTP 40[13]/.test(e.message)) {
        log('bluesky: la API pública rechazó la búsqueda; configura BLUESKY_HANDLE y BLUESKY_APP_PASSWORD');
        break;
      }
    }
    await sleep(500);
  }
  return [...out.values()];
}

module.exports = { fetchBluesky, normalize, postUrl, buildSearchUrls };
