import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './server.mjs';

test('Enterprise Dot API health, job creation, and triage transition', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const job = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Audit infra', mode: 'dot', simulate: false }),
    }).then((r) => r.json());
    assert.equal(job.status, 'busy');
    assert.equal(job.triageState, 'ready-for-agent');

    const triaged = await fetch(`${base}/api/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: job.id, state: 'done' }),
    }).then((r) => r.json());
    assert.equal(triaged.triageState, 'done');
  } finally {
    server.close();
  }
});
