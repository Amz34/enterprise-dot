import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Executes an intent using:
 * 1. Local agy CLI (/home/ubuntu/.local/bin/agy) — uses active agy Gemini instance & limits
 * 2. Gemini API (GEMINI_API_KEY) if set
 * 3. gh-skills (ghskill route) fallback
 */
export async function routeSkill(intent) {
  try {
    const { stdout } = await execFileAsync(
      '/home/ubuntu/.local/bin/agy',
      ['-p', intent],
      { timeout: 120000 }
    );
    if (stdout && stdout.trim()) {
      return { ok: true, routed: stdout.trim() };
    }
  } catch {
    // Fall through to GEMINI_API_KEY or ghskill
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: intent }] }],
          }),
        }
      );
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return { ok: true, routed: text };
    } catch (err) {
      return { ok: false, routed: `Gemini error: ${err.message}` };
    }
  }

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
