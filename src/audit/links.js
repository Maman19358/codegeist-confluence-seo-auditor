// Link classification + broken-link checking (external links only).
// The checker takes an injected fetch implementation so it can be unit
// tested without network; in Forge it runs on the global fetch (egress via
// permissions.external.fetch.backend).

const GENERIC_ANCHORS = new Set([
  'click here', 'here', 'link', 'this', 'read more', 'more', 'click',
  'klik di sini', 'di sini', 'baca selengkapnya', 'selengkapnya',
]);

/**
 * Classify a link href.
 * @param {string} href
 * @param {string|null} siteHost e.g. "myteam.atlassian.net" (null = unknown)
 * @returns {'internal'|'external'|'other'}
 */
function classifyLink(href, siteHost = null) {
  if (!href) return 'other';
  const h = href.trim();
  if (/^(mailto|tel|sms|javascript|data):/i.test(h)) return 'other';
  if (h.startsWith('#')) return 'internal'; // same-page anchor
  if (h.startsWith('/')) return 'internal'; // site-relative
  const m = h.match(/^https?:\/\/([^/:?#]+)/i);
  if (!m) return 'internal'; // relative link without scheme
  const host = m[1].toLowerCase();
  if (siteHost && host === siteHost.toLowerCase()) return 'internal';
  if (host.endsWith('.atlassian.net') && siteHost && siteHost.endsWith('.atlassian.net')) return 'internal';
  return 'external';
}

/** True when the anchor text is generic ("click here", "here", ...). */
function isGenericAnchor(text) {
  return GENERIC_ANCHORS.has((text || '').trim().toLowerCase());
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * HEAD-check external links with bounded concurrency.
 * @param {Array<{href:string,text:string}>} links (already classified external)
 * @param {function} fetchImpl fetch(url, opts) -> Response-like { status, ok }
 * @param {{concurrency?:number, timeoutMs?:number}} opts
 * @returns {Promise<Array<{href:string, status:'ok'|'broken'|'error'|'unchecked', httpStatus:number|null}>>}
 */
async function checkLinks(links, fetchImpl, opts = {}) {
  const concurrency = opts.concurrency || 5;
  const timeoutMs = opts.timeoutMs || 5000;
  const results = new Array(links.length);
  let next = 0;

  async function worker() {
    while (next < links.length) {
      const i = next;
      next += 1;
      const { href } = links[i];
      try {
        const res = await withTimeout(
          fetchImpl(href, { method: 'HEAD', redirect: 'follow' }),
          timeoutMs,
        );
        // Some servers reject HEAD (405) while GET works — treat 405 as ok-ish
        // and re-check with GET once.
        if (res.status === 405) {
          const get = await withTimeout(
            fetchImpl(href, { method: 'GET', redirect: 'follow' }),
            timeoutMs,
          );
          results[i] = {
            href,
            status: get.ok || (get.status >= 200 && get.status < 400) ? 'ok' : 'broken',
            httpStatus: get.status,
          };
        } else {
          results[i] = {
            href,
            status: res.ok || (res.status >= 200 && res.status < 400) ? 'ok' : 'broken',
            httpStatus: res.status,
          };
        }
      } catch (e) {
        results[i] = { href, status: 'error', httpStatus: null };
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, links.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

module.exports = { classifyLink, isGenericAnchor, checkLinks };
