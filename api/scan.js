// Vercel serverless function: sends the food photo to Google Gemini (free tier).
// The secret key lives in Vercel settings (GEMINI_API_KEY), never in the page.
// If one model is busy or out of free quota, the next model is tried automatically.
const MODELS = [
  'gemini-3.8-flash',      // most accurate (small free daily limit)
  'gemini-3.5-flash-lite', // fast, bigger free limit
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite'
];

const SYSTEM = 'You are a nutrition analyst for an international audience. Write all text in plain English only. Never use Bengali script, and never use Bengali or Hindi words written in English letters (like bhat, dal, shak, mach, murgi). If a dish has no English name, keep its name and add a short English description in brackets.';

async function ask(model, key, image, prompt, useSys) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        ...(useSys ? { systemInstruction: { parts: [{ text: SYSTEM }] } } : {}),
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: image } }] }],
        generationConfig: { responseMimeType: 'application/json' }
      })
    });
    const d = await r.json();
    return { ok: r.ok, status: r.status, d };
  } finally { clearTimeout(timer); }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'GEMINI_API_KEY is not set in Vercel settings (then Redeploy)' });
  const { image, prompt } = req.body || {};
  if (!image || image.length > 4000000 || !prompt || prompt.length > 6000) {
    return res.status(400).json({ error: 'Bad request' });
  }
  const errors = [];
  for (const model of MODELS) {
    try {
      let { ok, status, d } = await ask(model, key, image, prompt, true);
      // if a model rejects the extra instruction, retry the same model without it
      if (!ok && status === 400) ({ ok, status, d } = await ask(model, key, image, prompt, false));
      if (ok) {
        const t = ((d.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
        try {
          const j = JSON.parse(t.replace(/```json|```/g, ''));
          if (j && Array.isArray(j.items)) return res.status(200).json(j);
        } catch (e) {}
        errors.push(model + ': unreadable answer');
        continue;
      }
      errors.push(model + ': ' + (((d.error && d.error.message) || 'HTTP ' + status)).slice(0, 70));
    } catch (e) {
      errors.push(model + ': ' + (e.name === 'AbortError' ? 'too slow' : 'network error'));
    }
  }
  console.error('scan failed: ' + errors.join(' | '));
  return res.status(502).json({ error: 'busy' });
};
