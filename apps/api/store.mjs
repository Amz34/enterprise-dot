import fs from 'node:fs';
import path from 'node:path';

const DATA_FILE = path.resolve(process.cwd(), 'data/jobs.json');

export function loadState() {
  try {
    if (!fs.existsSync(DATA_FILE)) return { jobs: [], approvals: [] };
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return { jobs: [], approvals: [] };
  }
}

export function saveState(jobsMap, approvalsMap) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(
    DATA_FILE,
    JSON.stringify({ jobs: [...jobsMap.values()], approvals: [...approvalsMap.values()] }, null, 2)
  );
}
