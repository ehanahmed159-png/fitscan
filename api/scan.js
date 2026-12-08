// Vercel serverless function: sends the food photo to Google Gemini (free tier).
// The secret key lives in Vercel settings (GEMINI_API_KEY), never in the page.
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { image, prompt } = req.body || {};
  if (!image || image.length > 4000000 || !prompt || prompt.length > 3000) {
    return res.status(400).json({ error: 'Bad request' });
  }
  const model = 'gemini-2.5-flash'; // if Google retires it, change to the current free "flash" model
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: image } }] }],
        generationConfig: { responseMimeType: 'application/json' }
      })
    });
    const d = await r.json();
    if (!r.ok) return res.status(502).json({ error: (d.error && d.error.message) || 'AI error' });
    const t = ((d.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
    try { return res.status(200).json(JSON.parse(t.replace(/```json|```/g, ''))); }
    catch (e) { return res.status(200).json({ items: [] }); }
  } catch (e) {
    return res.status(500).json({ error: 'Server error' });
  }
};
