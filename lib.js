'use strict';

// Remove invisible chars / trademark symbols, collapse whitespace.
function cleanName(s) {
  return String(s || '')
    .replace(/[™®©℠]/g, '')         // must run before NFKC, which would turn ™ into "TM"
    .normalize('NFKC')              // also turns &nbsp; into a normal space
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const fold = (s) => cleanName(s).toLowerCase();

// "50,17 EUR" -> 50.17   "1.234,00 EUR" -> 1234
function parsePrice(text) {
  const t = String(text || '').replace(/\u00a0/g, ' ');
  const m = t.match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/\./g, '') + '.' + (m[2] || '0'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

// "/simpa-mobitel/tcl-onetouch-4042s?entityid=..." -> "tcl-onetouch-4042s"
function slugFromHref(href, base) {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    return u.pathname.split('/').filter(Boolean).pop() || null;
  } catch { return null; }
}

function cleanUrl(href, base) {
  if (!href) return null;
  try { const u = new URL(href, base); return u.origin + u.pathname; } catch { return null; }
}

// Returns a function: name -> reason string if excluded, otherwise null.
function buildExcluder(cfg = {}) {
  const names = new Set((cfg.names || []).map(fold));
  const matchers = (cfg.keywords || []).map((k) =>
    k.startsWith('re:')
      ? new RegExp(k.slice(3), 'i')
      : new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  return (name) => {
    const f = fold(name);
    if (names.has(f)) return 'on exclude list';
    const hit = matchers.find((r) => r.test(f));
    return hit ? `keyword ${hit}` : null;
  };
}

module.exports = { cleanName, fold, parsePrice, slugFromHref, cleanUrl, buildExcluder };
