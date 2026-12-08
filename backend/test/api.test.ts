import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fakeNotion, fakeSupabase, useFakes } from './fakes.js';

const db = await fakeSupabase({ projects: [] });
const notion = await fakeNotion();
useFakes(db.url, notion.url);
const { app } = await import('../src/app.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const { port } = server.address() as AddressInfo;
after(() => { server.closeAllConnections(); server.close(); db.close(); notion.close(); });

const call = (method: string, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; cors?: string }>((resolve, reject) => {
    request({ host: '127.0.0.1', port, method, path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode!, cors: res.headers['access-control-allow-origin'] as string | undefined });
    }).on('error', reject).end();
  });

test('the app and local scripts can use the API', async () => {
  assert.deepEqual(await call('GET', '/api/projects', { origin: 'http://localhost:5173' }), { status: 200, cors: 'http://localhost:5173' });
  assert.equal((await call('GET', '/api/projects')).status, 200);
});

test('other sites are refused, including requests with no preflight', async () => {
  for (const origin of ['https://evil.example', 'http://localhost:5173.evil.example', 'null']) {
    assert.deepEqual(await call('GET', '/api/projects', { origin }), { status: 403, cors: undefined });
    assert.equal((await call('POST', '/api/calls/c1/transcribe', { origin })).status, 403);
  }
});

test('a domain pointed at this machine is refused', async () => {
  assert.equal((await call('GET', '/api/projects', { host: 'evil.example' })).status, 403);
});

test('the preflight of the app passes', async () => {
  const res = await call('OPTIONS', '/api/projects', {
    origin: 'http://localhost:5173', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-author-name',
  });
  assert.equal(res.status, 204);
});
