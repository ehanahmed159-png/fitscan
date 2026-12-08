// Email OTP sign-up. Sends a 6-digit code by email, then creates a VERIFIED Firebase account.
// Needs 3 secrets in Vercel: FIREBASE_SERVICE_ACCOUNT, SMTP_USER, SMTP_PASS.
// If they are missing the app falls back to the normal Firebase verification link.
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const admin = require('firebase-admin');

function config() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT, user = process.env.SMTP_USER, pass = process.env.SMTP_PASS;
  if (!raw || !user || !pass) return null;
  try { return { sa: JSON.parse(raw), user, pass }; } catch (e) { return null; }
}
const sign = (secret, s) => crypto.createHmac('sha256', secret).update(s).digest('hex');
const okEmail = e => typeof e === 'string' && e.length < 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const c = config();
  if (!c) return res.status(501).json({ error: 'otp_off' });
  const b = req.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  if (!okEmail(email)) return res.status(400).json({ error: 'invalid-email' });
  const secret = c.sa.private_key;
  try {
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(c.sa) });

    if (b.action === 'send') {
      try { await admin.auth().getUserByEmail(email); return res.status(409).json({ error: 'email-already-in-use' }); }
      catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const exp = Date.now() + 10 * 60 * 1000;
      const sig = sign(secret, email + '|' + code + '|' + exp);
      const tr = nodemailer.createTransport({ service: 'gmail', auth: { user: c.user, pass: c.pass } });
      await tr.sendMail({
        from: 'FitScan <' + c.user + '>',
        to: email,
        subject: 'Your FitScan code: ' + code,
        text: 'Your FitScan verification code is ' + code + '. It expires in 10 minutes. If you did not request it, ignore this email.',
        html: '<div style="font-family:Arial,sans-serif"><h2>FitScan</h2><p>Your verification code is</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px">' + code + '</p><p>It expires in 10 minutes. If you did not request it, ignore this email.</p></div>'
      });
      return res.status(200).json({ token: exp + '.' + sig });
    }

    if (b.action === 'verify') {
      const code = String(b.code || '').trim(), token = String(b.token || ''), password = String(b.password || '');
      const [exp, sig] = token.split('.');
      if (!exp || !sig || Date.now() > Number(exp)) return res.status(400).json({ error: 'code-expired' });
      const want = sign(secret, email + '|' + code + '|' + exp);
      const a = Buffer.from(sig), w = Buffer.from(want);
      if (a.length !== w.length || !crypto.timingSafeEqual(a, w)) return res.status(400).json({ error: 'wrong-code' });
      if (password.length < 6) return res.status(400).json({ error: 'weak-password' });
      try { await admin.auth().createUser({ email, password, emailVerified: true }); }
      catch (e) {
        if (e.code === 'auth/email-already-exists') return res.status(409).json({ error: 'email-already-in-use' });
        throw e;
      }
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'bad-request' });
  } catch (e) {
    console.error('otp error', e && e.message);
    return res.status(500).json({ error: 'server' });
  }
};
