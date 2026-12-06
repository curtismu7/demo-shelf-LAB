// In a container, 127.0.0.1 is the container, not your machine. The shelf therefore connects to the host (SHELF_PROBE_HOST, by
// default host.docker.internal) for registered loopback demos, but still sends the registered Host header, because the demos
// refuse any other. The probe host is fixed by the environment: no request can choose it. Other URLs go through plain fetch.
// A loopback https demo (a lab that serves TLS with its own self-signed certificate) is read the same way, in a container or
// host-run (no probe host: it connects to the registered loopback name), without a certificate check: the traffic never leaves
// this machine and the probe is an unauthenticated GET. Every non-loopback https URL keeps plain fetch and its certificate check.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';

// The registered loopback names: the probe and the start command's `curl -k` skip the certificate check for these only.
export const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

export function createProbeFetch({ probeHost, fetchImpl = fetch, request = http.request, httpsRequest = https.request }) {
  return function probeFetch(url, init = {}) {
    const u = new URL(url);
    const tls = u.protocol === 'https:';
    if (!LOOPBACK_NAMES.has(u.hostname) || !(tls || (u.protocol === 'http:' && probeHost))) return fetchImpl(url, init);
    const bare = u.hostname.replace(/^\[|\]$/g, '');
    const opts = { host: probeHost || bare, port: u.port || (tls ? 443 : 80), path: `${u.pathname}${u.search}`, method: init.method || 'GET', headers: { ...init.headers, host: u.host }, signal: init.signal };
    if (tls) Object.assign(opts, { rejectUnauthorized: false, ...(net.isIP(bare) ? {} : { servername: bare }) });
    return new Promise((resolve, reject) => {
      const req = (tls ? httpsRequest : request)(
        opts,
        (res) => {
          try {
            const status = res.statusCode;
            // A status the Response constructor refuses (outside 200-599) is a failed probe, not a crash.
            if (!(status >= 200 && status <= 599)) { res.destroy(); return reject(new Error('bad-status')); }
            const headers = new Headers();
            for (const [k, v] of Object.entries(res.headers)) for (const x of [].concat(v)) headers.append(k, x);
            const noBody = status === 204 || status === 205 || status === 304;
            if (noBody) res.resume();
            res.on('error', () => {}); // a reset mid-body surfaces through the Response stream
            resolve(new Response(noBody ? null : Readable.toWeb(res), { status, headers }));
          } catch (e) {
            res.destroy();
            reject(e);
          }
        },
      );
      req.on('error', reject);
      req.end();
    });
  };
}
