'use strict';
// DEV.to (Forem) por su API pública v1. Solo lectura, sin credenciales.
// Artículos recientes por etiqueta; trae el cuerpo completo de los que caen en la ventana, con tope por corrida.
const { fetchJson, sleep } = require('../http');

const API = 'https://dev.to/api';
const HEADERS = { 'User-Agent': 'think4ever-listening', Accept: 'application/vnd.forem.api-v1+json' };

const tagsOf = (a) => (Array.isArray(a.tag_list) ? a.tag_list : String(a.tag_list || '').split(','))
  .map((s) => String(s).trim()).filter(Boolean);

// community: la etiqueta con la que se encontró (sirve para utm_content y para no_self_promo).
function normalize(a, tag = null) {
  const tags = tagsOf(a);
  const created = a.published_at || a.created_at;
  return {
    source: 'devto',
    external_id: String(a.id),
    url: String(a.url || ''),
    community: tag || tags[0] || 'dev.to',
    title: a.title || '',
    body: a.body_markdown || a.description || '',
    created_at: created ? new Date(created) : null,
    meta: { tags, comments: a.comments_count || 0, reactions: a.public_reactions_count || 0 },
  };
}

function buildTagUrls(cfg) {
  return (cfg.tags || []).map((tag) => ({ tag, url: `${API}/articles?tag=${encodeURIComponent(tag)}&per_page=100` }));
}

async function fetchDevTo(cfg = {}, { since, log = () => {} } = {}) {
  const sinceDate = since || new Date(Date.now() - 36 * 3600e3);
  const out = new Map();
  for (const r of buildTagUrls(cfg)) {
    try {
      const list = await fetchJson(r.url, { headers: HEADERS });
      for (const a of Array.isArray(list) ? list : []) {
        const item = normalize(a, r.tag);
        if (!item.url.startsWith('https://dev.to/')) continue;
        if (!item.created_at || item.created_at < sinceDate) continue;
        if (!out.has(item.external_id)) out.set(item.external_id, item);
      }
    } catch (e) {
      log(`devto [${r.tag}]: ${e.message}`);
    }
    await sleep(1000);
  }

  // La lista solo trae una descripción corta: se pide el artículo completo, con tope por corrida.
  const maxDetails = Number.isFinite(cfg.max_details) ? cfg.max_details : 40;
  let n = 0;
  for (const item of out.values()) {
    if (n++ >= maxDetails) break;
    try {
      const a = await fetchJson(`${API}/articles/${encodeURIComponent(item.external_id)}`, { headers: HEADERS });
      if (a.body_markdown) item.body = a.body_markdown;
    } catch (e) {
      log(`devto ${item.url}: ${e.message}`);
    }
    await sleep(1000);
  }
  return [...out.values()];
}

module.exports = { fetchDevTo, normalize, buildTagUrls };
