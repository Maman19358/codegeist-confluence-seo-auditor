// ADF (Atlassian Document Format) walker — extracts the plain-text model
// the audit needs from a Confluence page body (body-format=atlas_doc_format).
// Pure functions, no Forge dependency.
//
// Normalized page model:
// {
//   headings: [{ level: 1..6, text }],
//   text: "full plain text of the page",
//   links: [{ href, text, internal: boolean }],
//   media: [{ alt: string|null, type: string|null }],
//   wordCount, sentenceCount, syllables (via readability.analyzeText)
// }

const { analyzeText } = require('./readability');

/**
 * Extract the ADF document from a Confluence REST API v2 `body` object.
 *
 * The v2 API wraps every body format in a `{ representation, value }`
 * envelope, e.g.
 *   body: { atlas_doc_format: { representation: 'atlas_doc_format',
 *                                 value: { type: 'doc', ... } } }
 * Passing the envelope itself to the walker yields an empty page (the
 * envelope has no `type`/`content`), which is exactly what happened live
 * on 9 Dec 2026: "Test Audit Page" audited as 50/100 "empty (0 words)"
 * although the page has ~149 words. Always unwrap `.value` here.
 *
 * @param {object|null} body the `body` object of a v2 page response
 * @returns {object|null} the raw ADF doc, or null when there is none
 */
function extractAdfBody(body) {
  if (!body || typeof body !== 'object') return null;
  const fmt = body.atlas_doc_format;
  if (!fmt || typeof fmt !== 'object') return null;
  if (fmt.value && typeof fmt.value === 'object') return fmt.value;
  // Tolerate a raw ADF doc (older clients / test fixtures).
  if (fmt.type === 'doc') return fmt;
  return null;
}

/**
 * Defensive unwrap: if a whole `{ representation, value }` envelope (or
 * any `{ value: <ADF doc> }` wrapper) is passed where an ADF doc is
 * expected, return the inner doc. Lets normalizeAdf stay correct even if
 * a caller forgets extractAdfBody.
 */
function unwrapAdfDoc(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  if (doc.value && typeof doc.value === 'object' && doc.value.type === 'doc') return doc.value;
  return doc;
}

/** Collect the plain text of an ADF node (recursively). */
function nodeText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (Array.isArray(node.content)) return node.content.map(nodeText).join('');
  return '';
}

/** A text node may carry a `link` mark: { type: 'link', attrs: { href } }. */
function textLinkMark(node) {
  if (!node || node.type !== 'text' || !Array.isArray(node.marks)) return null;
  const mark = node.marks.find((m) => m.type === 'link' && m.attrs && m.attrs.href);
  return mark ? mark.attrs.href : null;
}

/** Walk the ADF tree once and collect headings / text / links / media. */
function walkAdf(doc) {
  const out = { headings: [], paragraphs: [], links: [], media: [] };

  function visit(node) {
    if (!node || typeof node !== 'object') return;
    switch (node.type) {
      case 'heading': {
        const level = (node.attrs && node.attrs.level) || 1;
        out.headings.push({ level, text: nodeText(node).trim() });
        break;
      }
      case 'paragraph': {
        const t = nodeText(node).trim();
        if (t) out.paragraphs.push(t);
        // Links live inside paragraph text nodes.
        collectLinks(node);
        break;
      }
      case 'media': {
        const attrs = node.attrs || {};
        out.media.push({ alt: attrs.alt || null, type: attrs.type || null });
        break;
      }
      case 'mediaSingle': {
        // Caption (if any) is a child `caption` node with text content.
        if (Array.isArray(node.content)) {
          for (const child of node.content) {
            if (child.type === 'media') {
              const attrs = child.attrs || {};
              const caption = node.content.find((c) => c.type === 'caption');
              out.media.push({
                alt: attrs.alt || null,
                type: attrs.type || null,
                caption: caption ? nodeText(caption).trim() : null,
              });
            } else if (child.type === 'caption') {
              // caption text also counts as page text
              const t = nodeText(child).trim();
              if (t) out.paragraphs.push(t);
            }
          }
        }
        return; // children already handled above; don't recurse generically
      }
      default: {
        if (Array.isArray(node.content)) node.content.forEach(visit);
        break;
      }
    }
  }

  function collectLinks(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'text') {
      const href = textLinkMark(node);
      if (href) out.links.push({ href, text: (node.text || '').trim() });
      return;
    }
    if (Array.isArray(node.content)) node.content.forEach(collectLinks);
  }

  visit(doc);
  return out;
}

/**
 * Build the normalized page model from an ADF doc + page metadata.
 * @param {object} doc ADF document (atlas_doc_format)
 * @param {object} meta { id, title, spaceId, lastModified, labels, isOrphan, duplicateTitle }
 * @returns {object} normalized page model
 */
function normalizeAdf(doc, meta = {}) {
  const walked = walkAdf(unwrapAdfDoc(doc) || { type: 'doc', version: 1, content: [] });
  // Headings also contribute their text to the full text.
  const headingText = walked.headings.map((h) => h.text).filter(Boolean);
  const fullText = [...headingText, ...walked.paragraphs].join(' ');
  const counts = analyzeText(fullText);
  return {
    id: meta.id || null,
    title: meta.title || '',
    spaceId: meta.spaceId || null,
    headings: walked.headings,
    text: fullText,
    links: walked.links,
    media: walked.media,
    wordCount: counts.words,
    sentenceCount: counts.sentences,
    syllables: counts.syllables,
    lastModified: meta.lastModified || null,
    labels: meta.labels || [],
    isOrphan: typeof meta.isOrphan === 'boolean' ? meta.isOrphan : null,
    duplicateTitle: !!meta.duplicateTitle,
  };
}

module.exports = { nodeText, walkAdf, normalizeAdf, extractAdfBody, unwrapAdfDoc };
