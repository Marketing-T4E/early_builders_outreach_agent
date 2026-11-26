'use strict';
// Corrida: traer hilos de todas las fuentes, filtrar sin costo, guardar lo nuevo, redactar con Claude.
const { fetchStackExchange } = require('./sources/stackexchange');
const { fetchHN } = require('./sources/hn');
const { fetchGitHub } = require('./sources/github');
const { fetchBluesky } = require('./sources/bluesky');
const { fetchDiscourse } = require('./sources/discourse');
const { fetchDevTo } = require('./sources/devto');

const FETCHERS = {
  stackexchange: fetchStackExchange,
  hn: fetchHN,
  github: fetchGitHub,
  bluesky: fetchBluesky,
  discourse: fetchDiscourse,
  devto: fetchDevTo,
};
const { prefilter } = require('./prefilter');
const { buildLink } = require('./utm');
const { lintReply } = require('./lint');
const { settings, loadSources } = require('./settings');

let running = false;

async function fetchAll(sources, { since, log }) {
  const errors = [];
  const capture = (m) => { errors.push(m); log(m); };
  // Solo las fuentes con sección en config/sources.json.
  const names = Object.keys(FETCHERS).filter((n) => sources[n]);
  const results = await Promise.allSettled(names.map((n) => FETCHERS[n](sources[n], { since, log: capture })));
  const items = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') items.push(...r.value);
    else capture(`${names[i]}: ${r.reason.message}`);
  });
  return { items, errors };
}

// dryRun: no usa la base ni Claude; devuelve los candidatos que pasarían el filtro.
async function runScan({ triggerBy = 'programado', dryRun = false, log = console.log } = {}) {
  if (running) throw new Error('Ya hay una corrida en curso');
  running = true;
  const stats = { fetched: 0, candidates: 0, newThreads: 0, drafted: 0, queued: 0, purged: 0, errors: [] };
  let runId = null;
  try {
    const cfg = settings();
    const sources = loadSources();
    const since = new Date(Date.now() - cfg.lookbackHours * 3600e3);
    const store = dryRun ? null : require('./store');
    if (!dryRun) {
      runId = await store.startRun(triggerBy);
      stats.purged = await store.purgeOlderThan(90);
    }

    const { items, errors } = await fetchAll(sources, { since, log });
    stats.errors.push(...errors);
    stats.fetched = items.length;
    const candidates = prefilter(items, sources.prefilter);
    stats.candidates = candidates.length;
    log(`traídos ${items.length}, pasan el filtro ${candidates.length}`);
    if (dryRun) return { stats, candidates };

    const known = await store.knownKeys(candidates);
    for (const c of candidates) {
      if (known.has(`${c.source}:${c.external_id}`)) continue;
      if (await store.insertCandidate(c)) stats.newThreads++;
    }

    if (!String(process.env.ANTHROPIC_API_KEY || '').trim()) {
      const msg = 'sin ANTHROPIC_API_KEY: los hilos quedan pendientes hasta que esté configurada';
      stats.errors.push(msg);
      log(msg);
      return { stats };
    }
    const { draftReply, isSystemicError } = require('./drafter');
    const noPromo = (src) => new Set((sources[src]?.no_self_promo || []).map((s) => s.toLowerCase()));
    const pending = await store.pendingForDrafting(cfg.maxLlmPerRun);
    for (const t of pending) {
      const linkUrl = cfg.linksEnabled
        ? buildLink({ destination: cfg.linkDestination, channel: t.source, campaign: cfg.utmCampaign, community: t.community })
        : null;
      const item = { source: t.source, community: t.community, title: t.title, body: t.excerpt };
      try {
        const { result, model } = await draftReply(item, {
          linksEnabled: cfg.linksEnabled,
          linkUrl,
          noSelfPromo: noPromo(t.source).has(String(t.community).toLowerCase()),
        });
        const lint = lintReply(result.reply, { linksEnabled: cfg.linksEnabled, linkUrl, mentionsBrand: result.mentions_brand, source: t.source });
        const status = await store.saveDraft(t.id, { result, model, linkUrl, lint, minScore: cfg.minRelevance });
        stats.drafted++;
        if (status === 'en_cola') stats.queued++;
      } catch (e) {
        if (isSystemicError(e)) {
          // Clave inválida, límite de uso o caída de la API: no es culpa del hilo.
          // Se detiene la corrida y los hilos siguen pendientes para la próxima.
          stats.errors.push(`El agente no está disponible (${e.status || e.name}): se reintenta en la próxima corrida`);
          log(stats.errors[stats.errors.length - 1]);
          break;
        }
        stats.errors.push(`hilo ${t.id}: ${e.message}`);
        await store.markError(t.id, e.message);
      }
    }
    log(`nuevos ${stats.newThreads}, redactados ${stats.drafted}, a la cola ${stats.queued}`);
    return { stats };
  } finally {
    if (runId) await require('./store').finishRun(runId, stats).catch((e) => log(`finishRun: ${e.message}`));
    running = false;
  }
}

function isRunning() { return running; }

module.exports = { runScan, isRunning, fetchAll, FETCHERS };
