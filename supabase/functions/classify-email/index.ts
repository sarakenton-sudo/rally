import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { aiRequestGate } from '../_shared/aiConsent.ts';
import { classifyEmail } from '../_shared/classify-email.ts';

const CLAUDE_API_KEY = Deno.env.get('CLAUDE_API_KEY') ?? '';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    });
  }

  try {
    // AI consent (00111): signed-in user who allowed AI, once enforcement is on.
    const denied = await aiRequestGate(req);
    if (denied) return denied;
    if (!CLAUDE_API_KEY) {
      console.error('CLAUDE_API_KEY not set');
      return jsonResponse({ error: 'API key not configured' }, 500);
    }

    const { from, subject, body, schedule_url } = await req.json();

    if (!from && !subject && !body) {
      return jsonResponse({ error: 'Missing email content' }, 400);
    }

    // Classify the email
    const result = await classifyEmail(CLAUDE_API_KEY, from ?? '', subject ?? '', body ?? '');

    // If a schedule_url was found and we don't have schedule_available_date, try fetching the URL
    const scheduleUrl = schedule_url || String(result.extractedData?.schedule_url ?? '');
    if (scheduleUrl && !result.extractedData?.schedule_available_date) {
      try {
        // The URL comes from the request or the email, so fetch it defensively
        // (public http(s) hosts only, standard ports, time and size limits).
        const pageText = await safeFetchText(scheduleUrl);
        if (pageText) {
          // Strip HTML and truncate
          const cleanText = pageText
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 3000);

          if (cleanText.length > 50) {
            // Ask Claude to extract schedule dates from the page content
            const dateResult = await extractDatesFromPage(CLAUDE_API_KEY, cleanText, scheduleUrl);
            if (dateResult.schedule_available_date) {
              result.extractedData.schedule_available_date = dateResult.schedule_available_date;
            }
            if (dateResult.schedule_available_description) {
              result.extractedData.schedule_available_description = dateResult.schedule_available_description;
            }
            if (dateResult.ticket_sales_date) {
              result.extractedData.ticket_sales_date = dateResult.ticket_sales_date;
            }
            if (dateResult.ticket_sales_description) {
              result.extractedData.ticket_sales_description = dateResult.ticket_sales_description;
            }
          }
        }
      } catch (fetchErr) {
        console.error('Failed to fetch schedule URL:', fetchErr);
      }
    }

    return jsonResponse({
      classification: result.classification,
      action: result.action,
      summary: result.summary,
      extracted_data: result.extractedData,
    });
  } catch (err) {
    console.error('Classify email error:', err);
    return jsonResponse({ error: 'Classification failed' }, 500);
  }
});

async function extractDatesFromPage(
  apiKey: string,
  pageText: string,
  url: string,
): Promise<Record<string, string>> {
  if (!apiKey) return {};

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 512,
      system: `You are extracting schedule and ticket timing information from a tournament/event webpage.
Look for:
- When the schedule/pools/brackets will be posted (e.g., "Schedule posted Wednesday before event")
- When ticket sales start
- Any other timing information about schedule availability

Respond with JSON only. Include only fields you find:
{
  "schedule_available_date": "YYYY-MM-DD (computed if possible)",
  "schedule_available_description": "raw text about when schedule posts",
  "ticket_sales_date": "YYYY-MM-DD",
  "ticket_sales_description": "raw text about ticket sales timing"
}
If no relevant dates found, respond with {}`,
      messages: [{
        role: 'user',
        content: `URL: ${url}\n\nPage content:\n${pageText}`,
      }],
    }),
  });

  if (!response.ok) return {};

  try {
    const data = await response.json();
    const rawText = data.content?.[0]?.text ?? '';
    return JSON.parse(rawText.match(/\{[\s\S]*\}/)?.[0] ?? '{}');
  } catch {
    return {};
  }
}

// ---- Safe page fetch (SSRF guard) ----
const FETCH_TIMEOUT_MS = 8000;
const MAX_PAGE_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;

function ipv4Private(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && p[2] === 0) || (a === 198 && (b === 18 || b === 19));
}

function ipv6Private(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (v === '::' || v === '::1') return true;
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Private(mapped[1]);
  if (v.startsWith('::ffff:')) return true; // hex-form mapped v4 — just refuse
  return /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}

const isIpv4 = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h);
const isIpv6 = (h: string) => h.includes(':');

async function hostIsPublic(hostname: string): Promise<boolean> {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (isIpv4(host)) return !ipv4Private(host);
  if (isIpv6(host)) return !ipv6Private(host);
  if (!host.includes('.')) return false;
  try {
    const [a, aaaa] = await Promise.all([
      Deno.resolveDns(host, 'A').catch(() => [] as string[]),
      Deno.resolveDns(host, 'AAAA').catch(() => [] as string[]),
    ]);
    const all = [...a, ...aaaa];
    if (!all.length) return false;
    return all.every((ip) => (isIpv4(ip) ? !ipv4Private(ip) : !ipv6Private(ip)));
  } catch {
    return false; // can't verify → don't fetch
  }
}

async function checkUrl(raw: string): Promise<URL | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443'))) return null;
  return (await hostIsPublic(u.hostname)) ? u : null;
}

/** Fetch a public web page's text, or null if the URL isn't allowed / fails. */
async function safeFetchText(raw: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = raw;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = await checkUrl(current);
      if (!url) { console.warn('[classify-email] schedule URL refused:', current.slice(0, 200)); return null; }
      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': 'RallyHUB/1.0' },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel();
        if (!loc) return null;
        current = new URL(loc, url).toString();
        continue;
      }
      if (!res.ok || !res.body) { await res.body?.cancel(); return null; }
      const declared = Number(res.headers.get('content-length') ?? '0');
      if (declared > MAX_PAGE_BYTES) { await res.body.cancel(); return null; }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_PAGE_BYTES) { await reader.cancel(); break; }
        chunks.push(value);
      }
      const buf = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let off = 0;
      for (const c of chunks) { buf.set(c, off); off += c.length; }
      return new TextDecoder().decode(buf);
    }
    return null; // too many redirects
  } catch (err) {
    console.error('Failed to fetch schedule URL:', err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
