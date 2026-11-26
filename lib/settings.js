'use strict';
// Configuración leída de variables de entorno y de config/sources.json.
const fs = require('fs');
const path = require('path');

const SOURCES_PATH = path.join(__dirname, '..', 'config', 'sources.json');

function loadSources() {
  return JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
}

const flag = (v, dflt) => (v == null || v === '' ? dflt : v === '1' || v.toLowerCase() === 'true');
const num = (v, dflt) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : dflt);

// Las cuatro variables que activan el login con Microsoft, como en latam_growth (ver lib/auth.js).
const MS_VARS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AUTH_REDIRECT_URI'];
const msConfigured = (env = process.env) => MS_VARS.every((k) => String(env[k] || '').trim());

function settings(env = process.env) {
  return {
    linksEnabled: flag(env.LINKS_ENABLED, false),
    linkDestination: env.LINK_DESTINATION || 'https://go.think4ever.com/developer-network-co',
    utmCampaign: env.UTM_CAMPAIGN || 'developer_network_co_202611',
    lookbackHours: num(env.LOOKBACK_HOURS, 36),
    maxLlmPerRun: num(env.MAX_LLM_PER_RUN, 40),
    minRelevance: num(env.MIN_RELEVANCE, 50),
    maxPostsPerPersonPerDay: num(env.MAX_POSTS_PER_PERSON_PER_DAY, 8),
    // Con login con Microsoft: encendido por defecto (quien edita no aprueba). Sin login (QA) todos actúan
    // como el mismo usuario y nadie podría aprobar lo que se editó, así que va apagado.
    requireDistinctApprover: flag(env.REQUIRE_DISTINCT_APPROVER, msConfigured(env)),
    scanEnabled: flag(env.SCAN_ENABLED, true),
    scanHour: num(env.SCAN_HOUR, 6),
  };
}

module.exports = { settings, loadSources, MS_VARS, msConfigured };
