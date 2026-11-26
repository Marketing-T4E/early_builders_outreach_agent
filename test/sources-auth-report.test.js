'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const stackexchange = require('../lib/sources/stackexchange');
const hn = require('../lib/sources/hn');
const github = require('../lib/sources/github');
const { requireAuth, authMode, QA_USER, missingAuthSettings, publicPrefix, toRoot, checkClaims } = require('../lib/auth');
const { settings } = require('../lib/settings');

const AUTH_KEYS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AUTH_REDIRECT_URI', 'SESSION_SECRET', 'BASE_PATH'];
function withEnv(vars, fn) {
  const saved = Object.fromEntries(AUTH_KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of AUTH_KEYS) delete process.env[k];
    Object.assign(process.env, vars);
    fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}
const MS = {
  AZURE_TENANT_ID: '11111111-2222-3333-4444-555555555555', AZURE_CLIENT_ID: 'c', AZURE_CLIENT_SECRET: 's',
  AUTH_REDIRECT_URI: 'https://host.example/project-abc/312/auth/microsoft/callback',
};
const { statements } = require('../db/migrate');
const { buildReport } = require('../lib/report');
const { clampResult } = require('../lib/drafter');
const { OUTPUT_SCHEMA } = require('../lib/brief');

test('normaliza una pregunta de Stack Exchange sin autor', () => {
  const n = stackexchange.normalize({ question_id: 42, link: 'https://es.stackoverflow.com/questions/42/x',
    title: '¿C&#243;mo evito que &quot;Claude&quot; pierda el contexto?', body: '<p>Uso Claude Code &amp; MCP</p>',
    creation_date: 1762700000, tags: ['claude-code'], owner: { display_name: 'someone' } }, 'es.stackoverflow');
  assert.equal(n.source, 'stackexchange');
  assert.equal(n.external_id, 'es.stackoverflow:42');
  assert.equal(n.community, 'es.stackoverflow');
  assert.equal(n.title, '¿Cómo evito que "Claude" pierda el contexto?');
  assert.equal(n.body, 'Uso Claude Code & MCP');
  assert.equal(n.meta.closed, false);
  assert.equal('author' in n || 'owner' in n, false);
});

test('Stack Exchange: una consulta por etiqueta y por frase, con la clave solo si existe', () => {
  const cfg = { sites: { stackoverflow: { tags: ['claude-code', 'cursor-ide'], search_phrases: ['ai code'] }, 'es.stackoverflow': { search_phrases: ['código IA'] } } };
  const reqs = stackexchange.buildRequests(cfg, 1762700000, '');
  assert.equal(reqs.length, 4);
  assert.match(reqs[0].url, /\/questions\?site=stackoverflow&tagged=claude-code&.*fromdate=1762700000/);
  assert.match(reqs[3].url, /\/search\/advanced\?site=es.stackoverflow&q=c%C3%B3digo%20IA/);
  assert.ok(reqs.every((r) => !r.url.includes('key=')));
  assert.ok(stackexchange.buildRequests(cfg, 1, 'abc').every((r) => r.url.includes('&key=abc')));
});

test('normaliza un comentario de HN', () => {
  const n = hn.normalize({ objectID: '42', _tags: ['comment'], story_title: 'Ask HN', comment_text: '<p>Hi &amp; bye</p>', created_at_i: 1762700000 });
  assert.equal(n.url, 'https://news.ycombinator.com/item?id=42');
  assert.equal(n.body, 'Hi & bye');
  assert.ok(n.title.startsWith('Comentario en'));
});

test('búsqueda de GitHub con fecha y repos', () => {
  const s = github.buildSearchStrings({ queries: ['mcp context'], repos: ['a/b'] }, new Date('2026-11-08T00:00:00Z'));
  assert.deepEqual(s, ['mcp context created:>=2026-11-08 repo:a/b']);
});

const call = (path, session = null) => {
  const req = { path, session }, out = {};
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; }, redirect(u) { out.redirect = u; } };
  requireAuth(req, res, () => { out.next = true; });
  return { req, out };
};

test('acceso: sin las variables AZURE_* no hay login (QA) y todo va a nombre del usuario de QA', () => withEnv({}, () => {
  assert.equal(authMode(), 'open');
  assert.deepEqual(missingAuthSettings(), ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AUTH_REDIRECT_URI']);
  const { req, out } = call('/api/queue');
  assert.equal(out.next, true);
  assert.deepEqual(req.user, { email: 'qa@think4ever.com', name: 'QA (sin login)' });
  req.user.email = 'otro';
  assert.equal(QA_USER.email, 'qa@think4ever.com');
  assert.equal(settings(process.env).requireDistinctApprover, false);
}));

test('acceso: con las cuatro variables AZURE_* se activa el login con Microsoft, como en latam_growth', () => withEnv(MS, () => {
  assert.equal(authMode(), 'microsoft');
  assert.deepEqual(missingAuthSettings(), ['SESSION_SECRET']);
  assert.equal(call('/api/queue').out.status, 401);
  assert.equal(call('/').out.redirect, 'login.html');
  assert.equal(call('/login.html').out.next, true);
  assert.equal(call('/auth/login').out.next, true);
  const ok = call('/api/queue', { user: { email: 'ana@think4ever.com', name: 'Ana' } });
  assert.deepEqual(ok.req.user, { email: 'ana@think4ever.com', name: 'Ana' });
  assert.equal(settings(process.env).requireDistinctApprover, true);
  // Con tres de cuatro sigue sin login.
  delete process.env.AZURE_CLIENT_SECRET;
  assert.equal(authMode(), 'open');
}));

test('acceso: prefijo público desde AUTH_REDIRECT_URI o BASE_PATH', () => {
  withEnv(MS, () => assert.equal(publicPrefix(), '/project-abc/312'));
  withEnv({ BASE_PATH: '/run/312/' }, () => assert.equal(publicPrefix(), '/run/312'));
});

test('acceso: redirecciones relativas según la profundidad', () => {
  assert.equal(toRoot('/'), '');
  assert.equal(toRoot('/auth/callback'), '../');
  assert.equal(toRoot('/auth/microsoft/callback'), '../../');
});

test('acceso: reglas del token (tenant, invitado, dominio)', () => {
  const T = MS.AZURE_TENANT_ID;
  const base = { tid: T, oid: 'o1', email: 'Ana@Think4Ever.com', name: 'Ana' };
  assert.equal(checkClaims(base, T, 'think4ever.com').email, 'ana@think4ever.com');
  assert.equal(checkClaims({ ...base, tid: 'otro' }, T, 'think4ever.com').reason, 'tenant');
  assert.equal(checkClaims({ ...base, idp: 'https://sts.windows.net/otro-tenant/' }, T, 'think4ever.com').reason, 'guest');
  assert.equal(checkClaims({ ...base, idp: `https://sts.windows.net/${T}/` }, T, 'think4ever.com').email, 'ana@think4ever.com');
  assert.equal(checkClaims({ ...base, email: 'ana@gmail.com' }, T, 'think4ever.com').reason, 'domain');
  assert.equal(checkClaims({ ...base, oid: '' }, T, 'think4ever.com').reason, 'token');
});

test('esquema: incluye users y sessions como el tablero', () => {
  const s = statements().join('\n');
  assert.match(s, /CREATE TABLE IF NOT EXISTS users/);
  assert.match(s, /CREATE TABLE IF NOT EXISTS sessions/);
  assert.equal(statements().length, 5);
});

test('salida de Claude se acota', () => {
  const r = clampResult({ relevant: false, relevance_score: 140, theme: 'x', persona: 'p99', risks: null, reply: 'algo' });
  assert.equal(r.relevance_score, 100);
  assert.equal(r.theme, 'otro');
  assert.equal(r.persona, 'p01-desarrolladores');
  assert.equal(r.reply, '');
});

test('esquema estricto: todas las propiedades requeridas', () => {
  assert.equal(OUTPUT_SCHEMA.additionalProperties, false);
  assert.deepEqual([...OUTPUT_SCHEMA.required].sort(), Object.keys(OUTPUT_SCHEMA.properties).sort());
});

test('reporte en Markdown', () => {
  const md = buildReport([
    { source: 'stackexchange', community: 'stackoverflow', url: 'https://r', title: 'T', status: 'publicado', relevance_score: 90,
      theme: 'hardening', persona: 'p01-desarrolladores', question_summary: 'Cómo endurecer', content_idea: 'Tutorial X',
      posted_url: 'https://stackoverflow.com/a/1', posted_at: '2026-11-09 12:00:00' },
  ], { days: 7, today: '2026-11-09' });
  assert.match(md, /Publicados:\*\* 1/);
  assert.match(md, /Tutorial X/);
  assert.match(md, /stackexchange · stackoverflow/);
});
