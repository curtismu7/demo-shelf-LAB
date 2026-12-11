import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadAll } from '../src/index.js';
import { allowedHostsFromEnv, alsoCatalogProblems, loadRegistry, RegistryError, validateDemos } from '../src/registry.js';

const ok = { id: 'demo-a', name: 'A', description: 'd', url: 'http://localhost:4500', composeFile: '/tmp/a/docker-compose.yml' };
const errs = (d, opts) => { try { validateDemos([d], opts); } catch (e) { return e.errors.join('\n'); } return ''; };

describe('validateDemos', () => {
  it('accepts a good entry and fills defaults', () => {
    const [d] = validateDemos([ok]);
    expect(d.healthPath).toBe('/api/health');
    expect(d.composeOverlays).toEqual([]);
  });
  it('accepts alsoCatalogIds as a short array of strings and refuses anything else', () => {
    expect(validateDemos([{ ...ok, alsoCatalogIds: ['A4', 'A5'] }])[0].alsoCatalogIds).toEqual(['A4', 'A5']);
    for (const bad of ['A4', [4], Array(11).fill('A4'), ['x'.repeat(41)]]) expect(errs({ ...ok, alsoCatalogIds: bad })).toMatch(/alsoCatalogIds must be an array/);
  });
  it('defaults where to installed and accepts mock and both with a mockUrl', () => {
    expect(validateDemos([ok])[0].where).toBe('installed');
    const mock = { ...ok, where: 'mock', mockUrl: 'http://localhost:4600' };
    expect(validateDemos([mock])[0]).toMatchObject({ where: 'mock', mockUrl: 'http://localhost:4600' });
    expect(validateDemos([{ ...mock, where: 'both' }])[0].where).toBe('both');
  });
  it('reserves <id>-mock when a both demo exists, in either order', () => {
    const both = { ...ok, id: 'aa', where: 'both', mockUrl: 'http://localhost:4600' };
    const clash = { ...ok, id: 'aa-mock' };
    expect(() => validateDemos([both, clash])).toThrow(/"aa-mock" is reserved/);
    expect(() => validateDemos([clash, both])).toThrow(/"aa-mock" is reserved/);
    expect(validateDemos([{ ...both, where: 'mock' }, clash])).toHaveLength(2);
  });
  it('lets a mock-only demo omit url', () => {
    const { url, ...noUrl } = ok; // eslint-disable-line no-unused-vars
    expect(errs({ ...noUrl, where: 'mock', mockUrl: 'http://localhost:4600' })).toBe('');
    expect(errs(noUrl)).toMatch(/url is not a valid URL/);
  });
  it('rejects mock or both without a mockUrl, and an unknown where', () => {
    expect(errs({ ...ok, where: 'mock' })).toMatch(/mockUrl is required when where is "mock"/);
    expect(errs({ ...ok, where: 'both' })).toMatch(/mockUrl is required when where is "both"/);
    expect(errs({ ...ok, where: 'cloud' })).toMatch(/where must be one of/);
  });
  it('applies the url rules to mockUrl', () => {
    const h = { ...ok, where: 'mock' };
    expect(errs({ ...h, mockUrl: 'ftp://localhost' })).toMatch(/mockUrl must be http or https/);
    expect(errs({ ...h, mockUrl: 'nope' })).toMatch(/mockUrl is not a valid URL/);
    expect(errs({ ...h, mockUrl: 'http://localhost/x' })).toBe('');
    expect(errs({ ...h, mockUrl: 'http://localhost/x?a=1' })).toMatch(/mockUrl must have no query or fragment/);
    expect(errs({ ...h, mockUrl: 'http://localhost/a%20b' })).toMatch(/mockUrl path must be a plain prefix/);
    expect(errs({ ...h, mockUrl: 'https://mocks.example/mock-authorize' }, { allowedHosts: ['mocks.example'] })).toBe('');
    expect(errs({ ...h, mockUrl: 'https://demos.example.com' })).toMatch(/SHELF_ALLOWED_HOSTS/);
    expect(errs({ ...h, mockUrl: 'https://demos.example.com' }, { allowedHosts: ['demos.example.com'] })).toBe('');
  });
  it('drops unknown keys', () => {
    expect(validateDemos([{ ...ok, evil: 1 }])[0].evil).toBeUndefined();
  });
  it('rejects duplicate ids', () => {
    expect(() => validateDemos([ok, ok])).toThrow(/duplicate id/);
  });
  it('rejects bad ids', () => {
    expect(errs({ ...ok, id: 'Bad Id' })).toMatch(/id must match/);
  });
  it('allows http(s) only', () => {
    expect(errs({ ...ok, url: 'ftp://localhost' })).toMatch(/http or https/);
    expect(errs({ ...ok, url: 'file:///etc/passwd' })).toMatch(/http or https/);
    expect(errs({ ...ok, url: 'nope' })).toMatch(/not a valid URL/);
  });
  it('allows loopback only, unless the host is explicitly allowed', () => {
    for (const u of ['http://127.0.0.1:1', 'http://localhost:1', 'http://[::1]:1', 'https://localhost']) expect(errs({ ...ok, url: u })).toBe('');
    expect(errs({ ...ok, url: 'http://169.254.169.254' })).toMatch(/not loopback/);
    expect(errs({ ...ok, url: 'http://example.com' })).toMatch(/SHELF_ALLOWED_HOSTS/);
    expect(errs({ ...ok, url: 'http://mac.local:4500' }, { allowedHosts: ['mac.local'] })).toBe('');
  });
  it('rejects credentials, paths and queries in the url', () => {
    expect(errs({ ...ok, url: 'http://u:p@localhost' })).toMatch(/credentials/);
    expect(errs({ ...ok, url: 'http://localhost/x?a=1' })).toMatch(/origin only/);
  });
  it('rejects a healthPath that is not a plain path', () => {
    for (const p of ['//evil.com/x', 'http://evil.com', '/a/../b', 'api/health', '/a?b=1']) expect(errs({ ...ok, healthPath: p })).toMatch(/healthPath/);
  });
  it('requires absolute compose paths with no shell characters', () => {
    expect(errs({ ...ok, composeFile: 'relative/x.yml' })).toMatch(/no demo root is set/);
    expect(errs({ ...ok, composeFile: '/tmp/a.yml; rm -rf /' })).toMatch(/shell characters/);
    expect(errs({ ...ok, composeFile: '/tmp/$(id)/a.yml' })).toMatch(/shell characters/);
    expect(errs({ ...ok, composeFile: '/tmp/../etc/a.yml' })).toMatch(/\.\./);
    expect(errs({ ...ok, composeFile: '/tmp/a.sh' })).toMatch(/\.yml/);
    expect(errs({ ...ok, composeOverlays: ['x.yml'] }, { demoRoot: undefined })).toMatch(/no demo root is set/);
    expect(errs({ ...ok, composeOverlays: 'a' })).toMatch(/array/);
    expect(errs({ ...ok, composeFile: undefined, composeOverlays: ['/tmp/o.yml'] })).toMatch(/needs composeFile/);
  });
  it('resolves a relative compose path against the demo root, so an entry works on any machine', () => {
    const a = validateDemos([{ ...ok, composeFile: 'p1az-inspector/docker-compose.yml', composeOverlays: ['x/o.yml'] }], { demoRoot: '/home/a/dev' })[0];
    const b = validateDemos([{ ...ok, composeFile: 'p1az-inspector/docker-compose.yml', composeOverlays: ['x/o.yml'] }], { demoRoot: '/home/b/src' })[0];
    expect(a.composeFile).toBe('/home/a/dev/p1az-inspector/docker-compose.yml');
    expect(b.composeFile).toBe('/home/b/src/p1az-inspector/docker-compose.yml');
    expect(a.composeOverlays).toEqual(['/home/a/dev/x/o.yml']);
    expect(errs({ ...ok, composeFile: '../outside/x.yml' }, { demoRoot: '/home/a/dev' })).toMatch(/\.\./);
  });
  it('an absolute compose path is kept exactly as written', () => {
    const out = validateDemos([{ ...ok, composeFile: '/opt/x/docker-compose.yml' }], { demoRoot: '/home/a/dev' })[0];
    expect(out.composeFile).toBe('/opt/x/docker-compose.yml');
  });
  it('reports every problem at once', () => {
    expect(errs({ id: 'x', url: 'ftp://x' })).toMatch(/id must[\s\S]*name[\s\S]*http or https/);
  });
});

describe('alsoCatalogProblems', () => {
  const cat = { items: [{ id: 'A4' }, { id: 'A5' }, { id: 'A11' }] };
  it('is quiet when every extra id is a catalog row nobody else claims', () => {
    expect(alsoCatalogProblems([{ id: 'x', catalogId: 'A11', alsoCatalogIds: ['A4', 'A5'] }], cat)).toEqual([]);
  });
  it('names a typo, the entry\'s own catalogId, and a row another demo claims', () => {
    const out = alsoCatalogProblems([{ id: 'x', catalogId: 'A11', alsoCatalogIds: ['A44', 'A11', 'A5'] }, { id: 'y', catalogId: 'A5' }], cat).join('\n');
    expect(out).toMatch(/x.*A44.*not a catalog row/);
    expect(out).toMatch(/x.*A11.*its own catalogId/);
    expect(out).toMatch(/x.*A5.*also claimed by y/);
  });
});

describe('loadRegistry', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-reg-'));
  const seedFile = path.join(dir, 'demos.json');
  const localFile = path.join(dir, 'local.json');
  fs.writeFileSync(seedFile, JSON.stringify({ demos: [ok] }));
  it('works without a local file', () => {
    expect(loadRegistry({ seedFile, localFile }).map((d) => d.id)).toEqual(['demo-a']);
  });
  it('merges local overrides over the seed by id and appends new ids', () => {
    fs.writeFileSync(localFile, JSON.stringify({ demos: [{ id: 'demo-a', url: 'http://localhost:4501' }, { ...ok, id: 'demo-b' }] }));
    const r = loadRegistry({ seedFile, localFile });
    expect(r.map((d) => [d.id, d.url])).toEqual([['demo-a', 'http://localhost:4501'], ['demo-b', 'http://localhost:4500']]);
  });
  it('names the file when JSON is broken', () => {
    fs.writeFileSync(localFile, '{nope');
    expect(() => loadRegistry({ seedFile, localFile })).toThrow(/demos.local.json: not valid JSON/);
  });
  it('fails clearly when the seed is missing', () => {
    expect(() => loadRegistry({ seedFile: path.join(dir, 'none.json'), localFile })).toThrow(RegistryError);
  });
  it('no host is allowed unless SHELF_ALLOWED_HOSTS names it', () => {
    expect(allowedHostsFromEnv({})).toEqual([]);
    expect(allowedHostsFromEnv({ SHELF_ALLOWED_HOSTS: 'Mocks.Example, a.example' })).toEqual(['mocks.example', 'a.example']);
  });
  it('the committed seed is valid', () => {
    const seed = new URL('../../data/demos.json', import.meta.url).pathname;
    // The demo root is the folder above the shelf repo, the same default the server uses.
    const demoRoot = path.resolve(path.dirname(seed), '..', '..');
    const demos = loadRegistry({ seedFile: seed, localFile: path.join(dir, 'absent.json'), allowedHosts: allowedHostsFromEnv({}), demoRoot });
    expect(demos).toHaveLength(119); // as before, plus ping-claude-code-LAB D159 (port 7855, 2026-12-11) (catalog D158 remains reserved for GraphQL). // as before, plus ai-control-lab D157 (port 7854, 2026-12-09), plus recognize-lab D156 (port 7852, 2026-12-06), plus verify-transactions-lab D155 (port 7849, 2026-12-05), plus agent-session-guard-lab D154 (port 7845, 2026-12-05), plus personal-agents-lab D152 (port 7850) and q4-targets-lab D153 (port 7851) (2026-11-30), plus ai-guard-demo-LAB D151 (2026-11-26), plus privilege-semantic-cache-lab D150 (2026-11-24), plus privilege-bedrock-assume-role-lab D148 and privilege-model-armor-lab D149 (2026-11-24), plus privilege-model-fallback-lab D146 and privilege-rate-limit-lab D147 (2026-11-24), plus demo-map-lab (2026-11-10), deploy-test-LAB, the 2026-11-03 batch (jev-lab D113, obo-lab D111, jit-lab D112), ping-services-stub (D114), and a2a-lab (D122) + idjag-runner (2026-11-07), then agent-preferences-lab, delegation-lab D120, demo-field-guide D115, diagram-prove-lab, hitl-mfa-lab D119, mcp-gateway-lab (2026-11-06 batch), then observability-lab D123 (port 7800), then privilege-logging-lab (port 7801), then field-notes-lab (port 7804), then env-map-lab (port 7805), then aggregate-entitlement-lab (port 7802), then pingone-events-lab D124 (port 7803), then ciba-hitl-lab, muse (D21), agentcore-pingone-demo-lab D114, meridian-a2a-hop D110 and gateway-suite-lab D118, which had lived only in a local file, then observability-run-lab D128 (port 7848, 2026-11-28), then pingcli-lab D126 (port 7806), then mcp-skills-lab (port 7807, no catalog id yet), then privilege-k8-kits (port 7809, 2026-11-10) and ai-demo-standalone D123 (2026-11-11), then privilege-api-explorer D131 (port 7813, 2026-11-12), then mfa-admin-mcp D132 (port 7815, 2026-11-12), then mfa-admin-mcp D132 (port 7815, 2026-11-12), then privilege-owasp-lab (port 7811) and pf-privilege-obo-lab (port 7810 row) (2026-11-11), then privilege-api-explorer D131 (port 7813, 2026-11-12), then mfa-admin-mcp D132 (port 7815, 2026-11-12), then workload-identity-lab D133 (port 7816, 2026-11-14), then privilege-bulk-users (port 7817, no catalog id yet, 2026-11-14), then pdf-to-md-lab (port 7818, D133 provisional, 2026-11-16), then cedar-in-privilege-lab (port 7820, D135 provisional, 2026-11-16), then poppy-verification (port 7821, D136 provisional, 2026-11-16), then the pingone-mcp-inspector row is removed (2026-11-18 retirement: merged into mfa-admin-mcp D132), then intent-console-lab D134 (port 7825, 2026-11-18), then privilege-google-secrets D137 (port 7827, 2026-11-19), then agent-privilege-guide D136 (port 7826, 2026-11-19), then privilege-shelf (port 7830, no catalog id yet, 2026-11-20), then pf-array-claims-lab (port 7828, D140, 2026-11-20), then spiffe-issuer moves to port 7829 and gets D141 (2026-11-20), then agent-identity-academy (port 7831, D142, 2026-11-20), then meridian-air-lab (port 7832, D1, 2026-11-21), then privilege-gateway-client (port 7833, 2026-11-21; D144 added 2026-11-22), then ciba-approval-sequence-LAB (port 7834, other session, 2026-11-21), then salesforce-privilege-lab (port 7835, D145, 2026-11-22)
    expect(demos.slice(0, 11).map((d) => [d.id, d.catalogId, d.url])).toEqual([
      ['p1az-inspector', 'B2', 'http://localhost:4840'],
      ['agent-gateway-inspector', 'D54', 'http://localhost:5850'],
      ['agent-audit-trail-lab', 'D17', 'http://localhost:6600'],
      ['progressive-trust-ladder', 'D29', 'http://127.0.0.1:6211'],
      ['chatgpt-mcp-flow', 'D25', 'http://localhost:6650'],
      ['mock-authorize', 'G4', 'http://localhost:4850'],
      ['stolen-token-lab', 'C22', 'http://localhost:4950'],
      ['mcp-elicitation-lab', 'D37', 'http://localhost:6800'],
      ['privilege-map', undefined, 'http://127.0.0.1:5301'],
      ['agent-governance-lab', 'D105', 'http://localhost:7300'],
      ['agent-kill-switch', 'D14', 'http://localhost:6550'],
    ]); // first-11 order drifted from the seed long before this edit; updated to the seed as it stands
  });
  it('the committed Claude Code entry has a usable portable registration', async () => {
    const seed = new URL('../../data/demos.json', import.meta.url).pathname;
    const demoRoot = path.resolve(path.dirname(seed), '..', '..');
    const demos = loadRegistry({ seedFile: seed, localFile: path.join(dir, 'absent.json'), allowedHosts: allowedHostsFromEnv({}), demoRoot });
    expect(demos.find((d) => d.id === 'ping-claude-code')).toMatchObject({
      name: 'Ping Identity sign-in for Claude Code',
      catalogId: 'D159',
      kind: 'Demo',
      repo: 'https://github.com/curtismu7/ping-claude-code-LAB',
      url: 'http://localhost:7855',
      healthPath: '/api/health',
      composeFile: path.join(demoRoot, 'ping-claude-code-LAB/docker-compose.yml'),
      tags: ['ai-agent-security', 'token-security', 'jwt', 'simulated'],
    });
    const raw = JSON.parse(fs.readFileSync(seed, 'utf8'));
    expect(raw.demos.find((d) => d.id === 'ping-claude-code').description.length).toBeLessThanOrEqual(300);
    const catalog = JSON.parse(fs.readFileSync(new URL('../../data/catalog.json', import.meta.url), 'utf8'));
    const row = catalog.items.find((d) => d.id === 'D159');
    expect(row).toMatchObject({ name: 'Ping Identity sign-in for Claude Code', kind: 'Demo', group: 'D', status: 'active' });
    const { demos: shelfDemos, catalog: shelfCatalog } = loadAll({ SHELF_SEED_FILE: seed, SHELF_LOCAL_FILE: path.join(dir, 'absent.json'), SHELF_DATA_DIR: dir });
    const { createApp } = await import('../src/app.js');
    const res = await request(createApp({ demos: shelfDemos, catalog: shelfCatalog, fetchFn: async () => { throw new Error('refused'); }, wait: async () => {}, maxRunningDemos: 100 }))
      .get('/api/shelf').set('Host', 'localhost:4400');
    expect(res.status).toBe(200);
    expect(res.body.demos.find((d) => d.id === 'ping-claude-code').proxyUrl)
      .toBe('https://local.ping-devops.com:8443/ping-claude-code/');
  });
  it('the committed seed registers the mcp-tools-LAB and mcp-resource-server-LAB entries with portable compose paths and the mcp-server-built tag', () => {
    const seed = new URL('../../data/demos.json', import.meta.url).pathname;
    const demos = loadRegistry({ seedFile: seed, localFile: path.join(dir, 'absent.json'), allowedHosts: allowedHostsFromEnv({}), demoRoot: path.resolve(path.dirname(seed), '..', '..') });
    const pick = (id) => demos.find((d) => d.id === id);
    expect(pick('mcp-tools')).toMatchObject({ catalogId: 'D3', kind: 'Tester', url: 'http://localhost:4810', repo: 'https://github.com/curtismu7/mcp-tools-LAB' });
    expect(pick('mcp-scanner')).toMatchObject({ catalogId: 'D4', kind: 'Tester', url: 'http://localhost:4810', repo: 'https://github.com/curtismu7/mcp-tools-LAB' });
    expect(pick('mcp-resource-server')).toMatchObject({ catalogId: 'D0', kind: 'Tool', url: 'http://localhost:7844', repo: 'https://github.com/curtismu7/mcp-resource-server-LAB' });
    const raw = JSON.parse(fs.readFileSync(seed, 'utf8')).demos; // the registry resolves composeFile to an absolute path; the seed keeps the portable form
    expect(Object.fromEntries(['mcp-tools', 'mcp-scanner', 'mcp-resource-server'].map((id) => [id, raw.find((d) => d.id === id).composeFile]))).toEqual({ 'mcp-tools': 'mcp-tools-LAB/docker-compose.yml', 'mcp-scanner': 'mcp-tools-LAB/docker-compose.yml', 'mcp-resource-server': 'mcp-resource-server-LAB/docker-compose.yml' });
    for (const id of ['mcp-tools', 'mcp-scanner', 'mcp-resource-server']) expect(pick(id).tags, id).toContain('mcp-server-built');
    // Port 4810 is shared on purpose (one app, two entries). Port 7828 is shared only because spiffe-issuer's
    // registration (PR #89 branch) predates pf-array-claims-lab's (PR #91, the registry's canonical 7828 owner):
    // the duplicate is a known clash that the owner must resolve by moving one lab's host port.
    const byPort = new Map();
    for (const d of demos) byPort.set(new URL(d.url).port, [...(byPort.get(new URL(d.url).port) || []), d.id]);
    expect([...byPort].filter(([, ids]) => ids.length > 1)).toEqual([['4810', ['mcp-tools', 'mcp-scanner']]]);
  });
  it('the committed pingone-signin-lab entry covers A4 and A5 too, with real catalog rows and a portable compose path', () => {
    const seed = new URL('../../data/demos.json', import.meta.url).pathname;
    const entry = JSON.parse(fs.readFileSync(seed, 'utf8')).demos.find((d) => d.id === 'pingone-signin-lab');
    const catalog = JSON.parse(fs.readFileSync(new URL('../../data/catalog.json', import.meta.url), 'utf8'));
    expect(entry).toMatchObject({ name: 'PingOne Sign-in LAB', kind: 'Demo', catalogId: 'A11', alsoCatalogIds: ['A4', 'A5'], composeFile: 'pingone-signin-LAB/docker-compose.yml', where: 'installed' });
    expect(entry.tags).toEqual(['pingone', 'sign-in-and-mfa', 'ciba', 'step-up', 'simulated', 'pingid']);
    for (const id of [entry.catalogId, ...entry.alsoCatalogIds]) expect(catalog.items.find((i) => i.id === id)?.status, id).toBe('active');
  });
  it('the committed seed gives no demo a bad alsoCatalogId, and the real shelf lists A4, A5 and A11 as covered, not planned', async () => {
    const { demos, catalog } = loadAll({ SHELF_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-seed-')) });
    expect(alsoCatalogProblems(demos, catalog)).toEqual([]);
    const { createApp } = await import('../src/app.js');
    const r = await request(createApp({ demos, catalog, fetchFn: async () => { throw new Error('refused'); }, wait: async () => {} })).get('/api/shelf').set('Host', 'localhost:4400');
    const planned = r.body.planned.map((p) => p.id);
    for (const id of ['A4', 'A5', 'A11']) expect(planned).not.toContain(id);
    expect(r.body.demos.find((d) => d.id === 'pingone-signin-lab').alsoCatalogIds).toEqual(['A4', 'A5']);
  });
});

describe('repo field', () => {
  const repoOf = (repo) => validateDemos([{ ...ok, repo }])[0].repo;
  it.each([
    ['https://github.com/curtismu7/demo-shelf-LAB', 'https://github.com/curtismu7/demo-shelf-LAB'],
    ['https://github.com/curtismu7/demo-shelf-LAB.git', 'https://github.com/curtismu7/demo-shelf-LAB'],
    ['https://github.com/a/b.c_d-e', 'https://github.com/a/b.c_d-e'],
  ])('accepts %s', (input, want) => expect(repoOf(input)).toBe(want));
  it('is optional', () => expect(validateDemos([ok])[0]).not.toHaveProperty('repo'));
  it.each([
    ['javascript:alert(1)'],
    ['http://github.com/o/n'],
    ['HTTPS://github.com/o/n'],
    ['https://github.com/o/n?x=1'],
    ['https://github.com/o/n#frag'],
    ['https://user@github.com/o/n'],
    ['https://user:pw@github.com/o/n'],
    ['https://github.com:443/o/n'],
    ['https://github.com.evil.example/o/n'],
    ['https://evil.example/github.com/o/n'],
    ['https://gitlab.com/o/n'],
    ['https://github.com/o/n/'],
    ['https://github.com/o/n/extra'],
    ['https://github.com/o'],
    ['https://github.com//n'],
    ['https://github.com/o/'],
    ['https://github.com/../n'],
    ['https://github.com/o/..'],
    ['https://github.com/o/.'],
    ['https://github.com/o/n .git'],
    ['https://github.com/o/n.git.git'],
    ['https://github.com/o/ n'],
    ['https://github.com/o/n\n'],
    ['https://github.com/o/n\nrm -rf /'],
    ['https://github.com/o/n;rm'],
    ['https://github.com/o/n$(id)'],
    ['https://github.com/o/`id`'],
    ['https://github.com/o/n&x'],
    ['https://github.com/o/n|x'],
    ["https://github.com/o/n'"],
    ['https://github.com/o/n\\x'],
    ['https://github.com/o/n%20x'],
    [`https://github.com/o/${'n'.repeat(101)}`],
    [`https://github.com/${'o'.repeat(40)}/n`],
    [`https://github.com/o/${'n'.repeat(300)}`],
    ['git@github.com:o/n.git'],
    [''],
    [42],
    [null],
    [['https://github.com/o/n']],
  ])('rejects %j', (bad) => expect(errs({ ...ok, repo: bad })).toMatch(/repo must be https:\/\/github\.com/));
  it('a local override replaces the seed repo, and a bad override stops the server', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-repo-'));
    const seedFile = path.join(dir, 'seed.json');
    const localFile = path.join(dir, 'local.json');
    fs.writeFileSync(seedFile, JSON.stringify({ demos: [{ ...ok, repo: 'https://github.com/o/seed' }] }));
    fs.writeFileSync(localFile, JSON.stringify({ demos: [{ id: 'demo-a', repo: 'https://github.com/o/mine.git' }] }));
    expect(loadRegistry({ seedFile, localFile, demoRoot: dir })[0].repo).toBe('https://github.com/o/mine');
    fs.writeFileSync(localFile, JSON.stringify({ demos: [{ id: 'demo-a', repo: 'javascript:1' }] }));
    expect(() => loadRegistry({ seedFile, localFile, demoRoot: dir })).toThrow(/repo must be/);
  });
});
