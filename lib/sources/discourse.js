'use strict';
// Foros Discourse (Cursor, OpenAI, Hugging Face, etc.) por su API pública de búsqueda. Solo lectura, sin
// credenciales. Busca temas nuevos (primer mensaje) y trae el texto completo de ese primer mensaje.
const { fetchJson, sleep } = require('../http');
const { decode } = require('./text');

const HEADERS = { 'User-Agent': 'think4ever-listening', Accept: 'application/json' };
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

function validHost(h) {
  return HOST_RE.test(String(h || ''));
}

function normalize(topic, post, host) {
  const created = topic.created_at || post?.created_at;
  return {
    source: 'discourse',
    external_id: `${host}:${topic.id}`,
    url: `https://${host}/t/${encodeURIComponent(topic.slug || 'topic')}/${topic.id}`,
    community: host,
    title: decode(topic.title || topic.fancy_title || ''),
    body: decode(post?.blurb || ''),
    created_at: created ? new Date(created) : null,
    meta: { closed: Boolean(topic.closed), archived: Boolean(topic.archived), posts: topic.posts_count || 0, topic_id: topic.id },
  };
}

// Una búsqueda por foro y por consulta. Cada foro puede traer sus propias consultas; si no, usa las comunes.
function buildSearchUrls(cfg, since) {
  const date = (since || new Date(Date.now() - 36 * 3600e3)).toISOString().slice(0, 10);
  const reqs = [];
  for (const [host, f] of Object.entries(cfg.forums || {})) {
    if (!validHost(host)) continue;
    for (const q of (f && f.queries) || cfg.queries || []) {
      const term = `${q} after:${date} in:first status:open order:latest`;
      reqs.push({ host, q, url: `https://${host}/search.json?q=${encodeURIComponent(term)}` });
    }
  }
  return reqs;
}

async function fetchDiscourse(cfg = {}, { since, log = () => {} } = {}) {
  const out = new Map();
  for (const r of buildSearchUrls(cfg, since)) {
    try {
      const data = await fetchJson(r.url, { headers: HEADERS });
      const topics = new Map((data.topics || []).map((t) => [t.id, t]));
      for (const p of data.posts || []) {
        const t = topics.get(p.topic_id);
        if (!t || (p.post_number && p.post_number !== 1)) continue;
        const item = normalize(t, p, r.host);
        if (item.meta.closed || item.meta.archived) continue;
        if (since && item.created_at && item.created_at < since) continue;
        out.set(item.external_id, item);
      }
    } catch (e) {
      log(`discourse ${r.host} "${r.q}": ${e.message}`);
    }
    await sleep(1500); // la búsqueda anónima de Discourse tiene límite por IP
  }

  // El extracto de la búsqueda es corto: se trae el primer mensaje completo, con tope por foro.
  const maxDetails = Number.isFinite(cfg.max_details_per_forum) ? cfg.max_details_per_forum : 20;
  const perHost = new Map();
  for (const item of out.values()) {
    const n = perHost.get(item.community) || 0;
    if (n >= maxDetails) continue;
    perHost.set(item.community, n + 1);
    try {
      const t = await fetchJson(`https://${item.community}/t/${item.meta.topic_id}.json`, { headers: HEADERS });
      const first = (t.post_stream?.posts || []).find((p) => p.post_number === 1);
      if (first?.cooked) item.body = decode(first.cooked);
    } catch (e) {
      log(`discourse ${item.url}: ${e.message}`);
    }
    await sleep(1000);
  }
  return [...out.values()];
}

module.exports = { fetchDiscourse, normalize, buildSearchUrls, validHost };
