// worker.js — Cloudflare Worker that holds your Groq keys so they never ship inside the extension.
// Deploy: paste this file into a Cloudflare Worker (dashboard -> Workers & Pages -> Edit code).
// Keys:   Settings -> Variables and Secrets -> add secret GROQ_API_KEYS = key1,key2,key3
// Then put the worker URL into DEFAULT_PROXY_URL in groq-pool.js and rebuild the .vsix.

const APP_TOKEN = 'codescale-v1';                 // must match PROXY_APP_TOKEN in groq-pool.js
const ALLOWED_MODELS = new Set([
  'openai/gpt-oss-120b',
  'qwen/qwen3.6-27b',
  'qwen/qwen3.8-27b',
  'meta-models/muse-spark-open',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct'
]);
const MAX_BODY_BYTES = 8_000_000; // images are sent as base64, so this must be big
const MAX_TOKENS_CAP = 8000;

let rr = 0;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') return new Response('ok');
    if (request.method !== 'POST' || url.pathname !== '/chat') return json({ error: { message: 'Not found' } }, 404);
    if (request.headers.get('x-codescale-app') !== APP_TOKEN) return json({ error: { message: 'Forbidden' } }, 403);

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: { message: 'Request too large' } }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: { message: 'Bad JSON' } }, 400); }

    if (!ALLOWED_MODELS.has(body.model)) return json({ error: { message: 'Model not allowed' } }, 400);
    body.stream = false;
    if (body.max_completion_tokens) body.max_completion_tokens = Math.min(body.max_completion_tokens, MAX_TOKENS_CAP);
    else body.max_tokens = Math.min(body.max_tokens || MAX_TOKENS_CAP, MAX_TOKENS_CAP);

    const keys = String(env.GROQ_API_KEYS || '').split(/[,\s;]+/).filter(Boolean);
    if (!keys.length) return json({ error: { message: 'Server has no keys configured' } }, 500);

    let last = { status: 502, text: '{"error":{"message":"All keys failed"}}', retry: null };
    for (let i = 0; i < keys.length; i++) {
      const key = keys[(rr + i) % keys.length];
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify(body)
      });
      const text = await r.text();
      if (r.ok) { rr = (rr + i + 1) % keys.length; return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } }); }
      last = { status: r.status, text, retry: r.headers.get('retry-after') };
      if ([400, 404, 413, 422].includes(r.status)) break; // bad request: other keys won't help
    }
    return new Response(last.text, { status: last.status, headers: { 'content-type': 'application/json', ...(last.retry ? { 'retry-after': last.retry } : {}) } });
  }
};

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
