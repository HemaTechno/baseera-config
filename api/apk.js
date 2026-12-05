// Baseera: one stable download link. /apk always points at the newest published APK, so the link Ibrahim sends
// people never goes stale and he never has to send a new one.
const CONFIG = 'https://raw.githubusercontent.com/HemaTechno/baseera-config/main/config.json';
const FALLBACK = 'https://github.com/HemaTechno/baseera-config/releases/tag/apk';

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let target = FALLBACK;
  try {
    const r = await fetch(`${CONFIG}?t=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
    const j = await r.json();
    const u = (j && j.update && (j.update.apkUrlVersioned || j.update.apkUrl)) || '';
    if (/^https:\/\//.test(u)) target = u;
  } catch {}
  res.statusCode = 302;
  res.setHeader('Location', target);
  res.end();
};
