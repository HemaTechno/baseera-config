// Baseera: anonymous install counter. The app sends a random id once, on its first launch.
// The id is hashed before it is stored, so the public stats file never holds anything that can be traced to a phone.
const crypto = require('crypto');

const REPO = process.env.GH_REPO || 'HemaTechno/baseera-config';
const BRANCH = process.env.GH_BRANCH || 'main';
const PATH = 'stats/installs.json';
const MAX_IDS = 20000;

const gh = (token) => ({
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
  'User-Agent': 'baseera-admin',
});

const blank = () => ({ ids: [], total: 0, versions: {}, updatedAt: null });

let dlCache = { n: 0, at: 0 };

// Total downloads of the versioned APK files, straight from the release counters. Cached for 5 minutes so a crowd of
// phones opening the app cannot burn through GitHub's unauthenticated rate limit.
async function downloadsTotal() {
  if (dlCache.at && Date.now() - dlCache.at < 5 * 60 * 1000) return dlCache.n;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/apk`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'baseera-admin' },
    });
    const j = await r.json();
    const n = (j.assets || [])
      .filter((a) => /^Baseera-1\.1\.\d+\.apk$/.test(a.name))
      .reduce((sum, a) => sum + (Number(a.download_count) || 0), 0);
    dlCache = { n, at: Date.now() };
    return n;
  } catch {
    return dlCache.n || 0;
  }
}

async function readStats(token) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${PATH}?ref=${BRANCH}`, { headers: gh(token) });
  if (r.status === 404) return { data: blank(), sha: null };
  const j = await r.json();
  if (!r.ok) throw new Error('GitHub: ' + (j.message || r.status));
  let data = blank();
  try { data = { ...blank(), ...JSON.parse(Buffer.from(j.content, 'base64').toString('utf8')) }; } catch {}
  data.ids = Array.isArray(data.ids) ? data.ids : [];
  data.versions = data.versions && typeof data.versions === 'object' ? data.versions : {};
  return { data, sha: j.sha };
}

async function writeStats(token, data, sha) {
  const text = JSON.stringify(data, null, 2) + '\n';
  const body = { message: 'stats: install ping', content: Buffer.from(text, 'utf8').toString('base64'), branch: BRANCH };
  if (sha) body.sha = sha;
  const put = await fetch(`https://api.github.com/repos/${REPO}/contents/${PATH}`, { method: 'PUT', headers: gh(token), body: JSON.stringify(body) });
  const pj = await put.json();
  if (!put.ok) throw new Error('GitHub: ' + (pj.message || put.status));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const pw = (req.headers['x-admin-password'] || '').toString();
    const expected = process.env.ADMIN_PASSWORD || '';
    const token = process.env.GH_TOKEN;
    const admin = !!expected && pw === expected && !!token;

    // Anyone may read the two totals (that is what the app shows in its info page). Per-version detail needs the
    // admin password.
    if (!admin) {
      let total = 0;
      try {
        if (token) {
          const { data } = await readStats(token);
          total = Number(data.total) || data.ids.length;
        }
      } catch {}
      return res.status(200).json({ ok: true, total, downloads: await downloadsTotal() });
    }

    try {
      const { data } = await readStats(token);
      return res.status(200).json({
        ok: true,
        total: Number(data.total) || data.ids.length,
        versions: data.versions,
        updatedAt: data.updatedAt,
        downloads: await downloadsTotal(),
      });
    } catch (e) { return res.status(502).json({ error: String((e && e.message) || e) }); }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const token = process.env.GH_TOKEN;
  if (!token) return res.status(200).json({ ok: false, error: 'GH_TOKEN غير مضبوط على السيرفر' });

  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); } catch { return res.status(400).json({ error: 'JSON غير صالح' }); }
  const id = body && typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{16,64}$/.test(id)) return res.status(400).json({ error: 'id غير صالح' });
  const v = body && typeof body.v === 'string' ? body.v.slice(0, 24) : '';

  const hash = crypto.createHash('sha256').update('baseera:' + id).digest('hex').slice(0, 20);

  try {
    const { data, sha } = await readStats(token);
    if (data.ids.includes(hash)) return res.status(200).json({ ok: true, dup: true });
    data.ids.push(hash);
    if (data.ids.length > MAX_IDS) data.ids = data.ids.slice(-MAX_IDS);
    data.total = data.ids.length;
    if (v) data.versions[v] = (Number(data.versions[v]) || 0) + 1;
    data.updatedAt = new Date().toISOString();
    await writeStats(token, data, sha);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(502).json({ ok: false, error: String((e && e.message) || e) });
  }
};
