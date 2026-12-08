// Audit orchestrator — ties the ADF walker, link checker and scorer together.
// Pure logic (no Forge imports); the Forge handlers in src/index.js fetch the
// ADF + metadata from Confluence and call auditPage() with the result.

const { normalizeAdf } = require('./adf');
const { classifyLink, checkLinks } = require('./links');
const { scorePage } = require('./score');
const { fleschReadingEase, fleschKincaidGrade } = require('./readability');

const MAX_LINKS_PER_AUDIT = 50;

/**
 * Audit a normalized page model.
 * @param {object} page normalized page (see adf.normalizeAdf)
 * @param {object} opts
 * @param {boolean} opts.checkLinksFlag verify external links (default true)
 * @param {function|null} opts.fetchImpl fetch implementation (Forge global fetch)
 * @param {string|null} opts.siteHost Confluence site host for classification
 * @param {number} opts.maxLinks cap on external links checked per audit
 * @returns {Promise<object>} full audit report
 */
async function auditPage(page, opts = {}) {
  const checkLinksFlag = opts.checkLinksFlag !== false;
  const fetchImpl = opts.fetchImpl || null;
  const siteHost = opts.siteHost || null;
  const maxLinks = opts.maxLinks || MAX_LINKS_PER_AUDIT;

  const classified = (page.links || []).map((l) => ({
    ...l,
    kind: classifyLink(l.href, siteHost),
  }));
  const internal = classified.filter((l) => l.kind === 'internal');
  const external = classified.filter((l) => l.kind === 'external');

  let linkResults = null;
  if (checkLinksFlag && fetchImpl && external.length > 0) {
    const toCheck = external.slice(0, maxLinks);
    const checked = await checkLinks(toCheck, fetchImpl, { concurrency: 5, timeoutMs: 5000 });
    const unchecked = external.slice(maxLinks).map((l) => ({ href: l.href, status: 'unchecked', httpStatus: null }));
    linkResults = [...checked, ...unchecked];
  } else if (checkLinksFlag && external.length > 0) {
    // No fetch available (e.g. pure local run): mark external as unchecked.
    linkResults = external.map((l) => ({ href: l.href, status: 'unchecked', httpStatus: null }));
  }

  const scored = scorePage(page, linkResults);
  const broken = (linkResults || []).filter((r) => r.status === 'broken').length;

  return {
    pageId: page.id,
    title: page.title,
    spaceId: page.spaceId,
    score: scored.score,
    grade: scored.grade,
    dimensions: scored.dimensions,
    findings: scored.findings,
    recommendations: scored.recommendations,
    stats: {
      wordCount: page.wordCount,
      sentenceCount: page.sentenceCount,
      headings: page.headings.length,
      links: { total: classified.length, internal: internal.length, external: external.length, broken },
      media: page.media.length,
      fleschReadingEase: fleschReadingEase(page.text),
      fleschKincaidGrade: fleschKincaidGrade(page.text),
    },
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Audit directly from an ADF doc + metadata (convenience wrapper).
 * @param {object} doc ADF document
 * @param {object} meta page metadata (see adf.normalizeAdf)
 * @param {object} opts same as auditPage
 */
async function auditAdf(doc, meta, opts = {}) {
  const page = normalizeAdf(doc, meta);
  return auditPage(page, opts);
}

module.exports = { auditPage, auditAdf, MAX_LINKS_PER_AUDIT };
