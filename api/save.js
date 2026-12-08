// Baseera admin: saves config.json to GitHub. The token never reaches the browser.
const REPO = process.env.GH_REPO || 'HemaTechno/baseera-config';
const BRANCH = process.env.GH_BRANCH || 'main';

const gh = (token, path) => ({
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
  'User-Agent': 'baseera-admin',
});

module.exports = async (req, res) => {
  const pw = (req.headers['x-admin-password'] || '').toString();
  const expected = process.env.ADMIN_PASSWORD || '';
  if (!expected) return res.status(500).json({ error: 'ADMIN_PASSWORD غير مضبوط على السيرفر' });
  if (pw !== expected) return res.status(401).json({ error: 'كلمة السر غلط' });

  if (req.method === 'GET') return res.status(200).json({ ok: true });

  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const token = process.env.GH_TOKEN;
  if (!token) return res.status(500).json({ error: 'GH_TOKEN غير مضبوط على السيرفر' });

  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); } catch { return res.status(400).json({ error: 'JSON غير صالح' }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'محتوى غير صالح' });

  // Group limits are enforced by the ward server, which reads this file, so a bad value is
  // refused here instead of being saved. 25 is the hard maximum and is not editable.
  if (body.groups !== undefined) {
    const g = body.groups || {};
    const def = Math.round(Number(g.defaultLimit)), max = Math.round(Number(g.maxLimit));
    if (!(def >= 5 && def <= 25) || !(max >= 5 && max <= 25) || def > max) {
      return res.status(400).json({ error: 'حدود المجموعات غلط: لازم بين ٥ و ٢٥ والافتراضي مايعدّيش الأقصى' });
    }
    body.groups = { defaultLimit: def, maxLimit: max, ownerCanChange: g.ownerCanChange !== false };
  }

  const api = `https://api.github.com/repos/${REPO}/contents/config.json`;
  try {
    const g = await fetch(`${api}?ref=${BRANCH}`, { headers: gh(token) });
    const gj = await g.json();
    if (!g.ok) return res.status(502).json({ error: 'GitHub: ' + (gj.message || g.status) });

    // Never let a stale admin page roll the published version backwards.
    let current = {};
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${REPO}/${BRANCH}/config.json?t=${Date.now()}`);
      if (r.ok) current = await r.json();
    } catch {}
    const curVc = (current && current.update && Number(current.update.versionCode)) || 0;
    const newVc = (body && body.update && Number(body.update.versionCode)) || 0;
    if (curVc > newVc) body.update = { ...(body.update || {}), versionCode: current.update.versionCode, versionName: current.update.versionName || body.update?.versionName };

    const text = JSON.stringify(body, null, 2) + '\n';
    const put = await fetch(api, {
      method: 'PUT',
      headers: gh(token),
      body: JSON.stringify({ message: 'admin: update config', content: Buffer.from(text, 'utf8').toString('base64'), sha: gj.sha, branch: BRANCH }),
    });
    const pj = await put.json();
    if (!put.ok) return res.status(502).json({ error: 'GitHub: ' + (pj.message || put.status) });
    return res.status(200).json({ ok: true, commit: pj.commit && pj.commit.sha, at: new Date().toISOString() });
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message || e) });
  }
};
