import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { routeSkill } from '../worker/runner.mjs';
import { notifyTelegram } from '../worker/notify.mjs';
import { loadState, saveState } from './store.mjs';

const PORT = Number(process.env.PORT || 3100);
const initial = loadState();
const jobs = new Map(initial.jobs.map((j) => [j.id, j]));
const approvals = new Map(initial.approvals.map((a) => [a.id, a]));
const sseClients = new Set();

const TRIAGE_STATES = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix', 'done'];

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { ok: true, service: 'enterprise-dot-api', jobs: jobs.size });
    }

    const apiToken = process.env.DOT_API_TOKEN;
    if (apiToken && url.pathname.startsWith('/api/')) {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${apiToken}`) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`event: init\ndata: ${JSON.stringify({ jobs: [...jobs.values()], approvals: [...approvals.values()] })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/jobs') {
      return sendJson(res, 200, { jobs: [...jobs.values()] });
    }

    if (req.method === 'POST' && url.pathname === '/api/jobs') {
      const body = await readJson(req);
      const id = crypto.randomUUID().slice(0, 8);
      const job = {
        id,
        prompt: body.prompt || '',
        mode: body.mode || 'dot', // chat | work | dot
        status: 'busy', // busy | ready | failed
        triageState: 'ready-for-agent',
        category: body.category || 'enhancement',
        createdAt: new Date().toISOString(),
        result: null,
      };
      jobs.set(id, job);
      saveState(jobs, approvals);
      broadcast('job:update', job);

      // Execute async background agy/gh-skills worker
      if (body.simulate !== false) {
        setTimeout(async () => {
          const current = jobs.get(id);
          if (!current) return;
          const skillRes = await routeSkill(current.prompt);
          current.status = 'ready';
          current.triageState = 'done';
          current.completedAt = new Date().toISOString();
          current.result = `Completed (${current.mode}): ${skillRes.routed}`;
          saveState(jobs, approvals);
          broadcast('job:update', current);
          notifyTelegram(`Enterprise Dot Ready (#${current.id}): ${current.result}`);
        }, Number(body.delayMs || 800));
      }

      return sendJson(res, 201, job);
    }

    if (req.method === 'POST' && url.pathname === '/api/triage') {
      const body = await readJson(req);
      const job = jobs.get(body.id);
      if (!job) return sendJson(res, 404, { error: 'Job not found' });
      if (body.state && !TRIAGE_STATES.includes(body.state)) {
        return sendJson(res, 400, { error: 'Invalid triage state' });
      }
      if (body.state) job.triageState = body.state;
      if (body.category) job.category = body.category;
      broadcast('job:update', job);
      return sendJson(res, 200, job);
    }

    if (req.method === 'POST' && url.pathname === '/api/approvals') {
      const body = await readJson(req);
      const id = crypto.randomUUID().slice(0, 8);
      const item = {
        id,
        title: body.title || 'Pending action',
        detail: body.detail || '',
        status: 'pending', // pending | approved | rejected
        createdAt: new Date().toISOString(),
      };
      approvals.set(id, item);
      broadcast('approval:update', item);
      return sendJson(res, 201, item);
    }

    if (req.method === 'POST' && url.pathname.startsWith('/api/approvals/')) {
      const id = url.pathname.split('/').pop();
      const item = approvals.get(id);
      if (!item) return sendJson(res, 404, { error: 'Approval not found' });
      const body = await readJson(req);
      item.status = body.decision === 'approved' ? 'approved' : 'rejected';
      broadcast('approval:update', item);
      return sendJson(res, 200, item);
    }

    // Serve static web app if requested
    const webDir = path.resolve(process.cwd(), 'apps/web');
    const filePath = path.join(webDir, url.pathname === '/' ? 'index.html' : url.pathname);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      const mime = ext === '.html' ? 'text/html' : ext === '.js' ? 'application/javascript' : ext === '.css' ? 'text/css' : ext === '.json' ? 'application/json' : 'text/plain';
      res.writeHead(200, { 'Content-Type': mime });
      return fs.createReadStream(filePath).pipe(res);
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createServer().listen(PORT, () => {
    console.log(`Enterprise Dot API listening on http://localhost:${PORT}`);
  });
}
