import { describe, expect, it } from 'vitest';
import { openUrl, startScript, expandWhere, proxyOpenUrl } from '../src/app.js';
import { validateDemos } from '../src/registry.js';

const base = { id: 'env-map-test', name: 'X', description: 'd', url: 'http://localhost:7805' };

describe('openPath', () => {
  it('appends openPath to the origin for Open, keeps url alone without it', () => {
    expect(openUrl({ ...base, openPath: '/#/diagram' })).toBe('http://localhost:7805/#/diagram');
    expect(openUrl(base)).toBe('http://localhost:7805');
  });
  it('start script opens the deep link but health-checks the origin', () => {
    const s = startScript({ ...base, composeFile: '/tmp/a/docker-compose.yml', openPath: '/#/diagram' });
    expect(s).toContain("open 'http://localhost:7805/#/diagram'");
    expect(s).toContain('curl -sfso /dev/null http://localhost:7805/api/health');
  });
  it('with a lab-proxy address the start script prints and opens that, and only the health probe stays on loopback', () => {
    const s = startScript({ ...base, composeFile: '/tmp/a/docker-compose.yml', proxyUrl: 'https://local.ping-devops.com:8443/env-map/' });
    expect(s).toContain('echo "When it is up, the app is at: https://local.ping-devops.com:8443/env-map/"');
    expect(s).toContain('open https://local.ping-devops.com:8443/env-map/ 2>/dev/null');
    expect(s).toContain('Open: https://local.ping-devops.com:8443/env-map/"');
    expect(s).toContain('curl -sfso /dev/null http://localhost:7805/api/health');
    expect(s.replace('curl -sfso /dev/null http://localhost:7805/api/health', '')).not.toMatch(/localhost|127\.0\.0\.1/);
  });
  it('a loopback https demo (self-signed) gets curl -k in its health wait; http and other hosts do not', () => {
    const tls = startScript({ ...base, url: 'https://localhost:5450', composeFile: '/tmp/a/docker-compose.yml' });
    expect(tls).toContain('until curl -ksfso /dev/null https://localhost:5450/api/health');
    expect(startScript({ ...base, composeFile: '/tmp/a/docker-compose.yml' })).toContain('until curl -sfso /dev/null http://localhost:7805/api/health');
    expect(startScript({ ...base, url: 'https://mocks.example', composeFile: '/tmp/a/docker-compose.yml' })).toContain('until curl -sfso /dev/null https://mocks.example/api/health');
  });
  it('validates openPath and keeps it', () => {
    expect(validateDemos([{ ...base, openPath: '/#/diagram' }])[0].openPath).toBe('/#/diagram');
    for (const bad of ['#/diagram', '//evil.com', '/../x', '/a b', 5]) {
      expect(() => validateDemos([{ ...base, openPath: bad }])).toThrow(/openPath/);
    }
  });
  it('mock card does not inherit openPath', () => {
    const cards = expandWhere([{ ...base, openPath: '/#/diagram', where: 'both', mockUrl: 'http://localhost:9999' }]);
    expect(cards.find((c) => c.where === 'mock').openPath).toBeUndefined();
  });

  it('the lab-proxy address gets the open path too, and is unchanged without one', () => {
    expect(proxyOpenUrl('/diagram-studio/', '/#all')).toBe('https://local.ping-devops.com:8443/diagram-studio/#all');
    expect(proxyOpenUrl('/diagram-studio/', undefined)).toBe('https://local.ping-devops.com:8443/diagram-studio/');
    expect(proxyOpenUrl('/lab', '/#/diagram')).toBe('https://local.ping-devops.com:8443/lab/#/diagram');
    expect(proxyOpenUrl(undefined, '/#all')).toBeNull();
  });
});
