'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const bluesky = require('../lib/sources/bluesky');
const discourse = require('../lib/sources/discourse');
const devto = require('../lib/sources/devto');
const { FETCHERS } = require('../lib/scan');
const { buildLink, SOURCE_BY_CHANNEL } = require('../lib/utm');
const { lintReply } = require('../lib/lint');
const { validatePostedUrl, RuleError } = require('../lib/store');
const { buildUserMessage } = require('../lib/brief');
const { loadSources } = require('../lib/settings');

test('cada fuente configurada tiene módulo y utm_source; Reddit ya no existe', () => {
  const sources = loadSources();
  for (const name of ['stackexchange', 'hn', 'github', 'bluesky', 'discourse', 'devto']) {
    assert.equal(typeof FETCHERS[name], 'function', name);
    assert.equal(SOURCE_BY_CHANNEL[name], name);
    assert.ok(sources[name], `config/sources.json sin ${name}`);
  }
  assert.equal('reddit' in FETCHERS || 'reddit' in sources || 'reddit' in SOURCE_BY_CHANNEL, false);
});

test('Bluesky: URL por DID, sin autor, título desde la primera línea', () => {
  const n = bluesky.normalize({
    uri: 'at://did:plc:abc123/app.bsky.feed.post/3kxyz',
    author: { did: 'did:plc:abc123', handle: 'someone.bsky.social' },
    record: { text: 'Claude Code keeps losing context between sessions\nany tips?', createdAt: '2026-11-25T10:00:00Z', langs: ['en'] },
    likeCount: 3,
  });
  assert.equal(n.source, 'bluesky');
  assert.equal(n.url, 'https://bsky.app/profile/did:plc:abc123/post/3kxyz');
  assert.equal(n.title, 'Claude Code keeps losing context between sessions');
  assert.ok(!JSON.stringify(n).includes('someone.bsky.social'));
  assert.equal(bluesky.postUrl('at://evil/x'), null);
  const [r] = bluesky.buildSearchUrls({ queries: ['mcp server'], lang: 'es' }, new Date('2026-11-25T00:00:00Z'));
  assert.match(r.url, /^https:\/\/public\.api\.bsky\.app\/xrpc\/app\.bsky\.feed\.searchPosts\?q=mcp%20server&sort=latest&limit=100&since=2026-11-25T00%3A00%3A00.000Z&lang=es$/);
});

test('Discourse: búsqueda por foro, solo dominios válidos, y tema normalizado', () => {
  const reqs = discourse.buildSearchUrls({
    forums: { 'forum.cursor.com': {}, 'discuss.huggingface.co': { queries: ['mcp'] }, 'evil.com/x?': {} },
    queries: ['context', 'security review'],
  }, new Date('2026-11-25T00:00:00Z'));
  assert.equal(reqs.length, 3);
  assert.ok(reqs.every((r) => r.url.startsWith(`https://${r.host}/search.json?q=`)));
  assert.match(decodeURIComponent(reqs[0].url), /context after:2026-11-25 in:first status:open order:latest/);
  assert.equal(reqs[2].host, 'discuss.huggingface.co');

  const n = discourse.normalize({ id: 77, slug: 'agent-forgets', title: 'Agent forgets &quot;rules&quot;', created_at: '2026-11-25T12:00:00Z' },
    { blurb: 'How do I keep context&hellip;', username: 'x' }, 'forum.cursor.com');
  assert.equal(n.external_id, 'forum.cursor.com:77');
  assert.equal(n.url, 'https://forum.cursor.com/t/agent-forgets/77');
  assert.equal(n.community, 'forum.cursor.com');
  assert.equal(n.title, 'Agent forgets "rules"');
  assert.ok(!JSON.stringify(n).includes('username'));
});

test('DEV.to: normaliza artículo con la etiqueta de búsqueda como comunidad', () => {
  const n = devto.normalize({ id: 123, url: 'https://dev.to/someone/my-post-1abc', title: 'Vibe coded to prod?',
    description: 'short', tag_list: ['ai', 'vibecoding'], published_at: '2026-11-25T09:00:00Z', user: { username: 'someone' } }, 'vibecoding');
  assert.equal(n.source, 'devto');
  assert.equal(n.external_id, '123');
  assert.equal(n.community, 'vibecoding');
  assert.equal(n.body, 'short');
  assert.deepEqual(devto.buildTagUrls({ tags: ['mcp'] }).map((r) => r.url), ['https://dev.to/api/articles?tag=mcp&per_page=100']);
});

test('UTM para las fuentes nuevas', () => {
  const u = new URL(buildLink({ destination: 'https://go.think4ever.com/x', channel: 'discourse', campaign: 'c', community: 'forum.cursor.com' }));
  assert.equal(u.searchParams.get('utm_source'), 'discourse');
  assert.equal(u.searchParams.get('utm_content'), 'forum_cursor_com');
});

test('Bluesky: más de 300 caracteres bloquea la aprobación; otras fuentes no', () => {
  const long = 'Keep a short spec file in the repo and point the agent at it each session. '.repeat(5);
  assert.ok(long.length > 300);
  assert.equal(lintReply(long, { source: 'bluesky' }).ok, false);
  assert.equal(lintReply(long, { source: 'devto' }).ok, true);
  assert.equal(lintReply('Short and useful.', { source: 'bluesky' }).ok, true);
  assert.match(buildUserMessage({ source: 'bluesky', community: 'bluesky', title: 't', body: 'b' }, {}), /300 characters/);
});

test('URL publicada en las fuentes nuevas', () => {
  assert.equal(validatePostedUrl('bluesky', 'https://bsky.app/profile/did:plc:x/post/abc'), 'https://bsky.app/profile/did:plc:x/post/abc');
  assert.equal(validatePostedUrl('devto', 'https://dev.to/me/comment/2abc'), 'https://dev.to/me/comment/2abc');
  const thread = 'https://forum.cursor.com/t/x/77';
  assert.equal(validatePostedUrl('discourse', 'https://forum.cursor.com/t/x/77/3', thread), 'https://forum.cursor.com/t/x/77/3');
  const bad = [
    ['bluesky', 'https://bsky.app.evil.io/x', null],
    ['devto', 'https://evildev.to/x', null],
    ['discourse', 'https://community.openai.com/t/x/1', thread],
    ['discourse', 'https://forum.cursor.com/t/x/1', null],
    ['discourse', 'http://forum.cursor.com/t/x/77', thread],
  ];
  for (const [src, url, t] of bad) assert.throws(() => validatePostedUrl(src, url, t), RuleError, `${src} ${url}`);
});
