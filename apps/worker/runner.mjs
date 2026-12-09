import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Routes an intent through gh-skills when available, or returns a structured plan.
 */
export async function routeSkill(intent) {
  try {
    const { stdout } = await execFileAsync('ghskill', ['route', intent], { timeout: 5000 });
    return { ok: true, routed: stdout.trim() };
  } catch {
    return { ok: false, routed: `fallback: ${intent}` };
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const intent = process.argv.slice(2).join(' ') || 'check infra health';
  routeSkill(intent).then((res) => console.log(JSON.stringify(res, null, 2)));
}
