// Forge function handlers for the Confluence SEO & Readability Auditor.
//
// Each rovo:mcp action maps to ONE function module (see manifest.yml) whose
// handler is exported here. Action inputs arrive as top-level fields of the
// request object (per the Forge rovo:mcp docs).
//
// NOTE: no Forge LLM is used anywhere in this app (0 free credits; the
// developer pays for every call, including during judging). Readability is
// computed with plain arithmetic in src/audit/.

import api, { route } from '@forge/api';
import kvs from '@forge/kvs';
import Resolver from '@forge/resolver';
import { auditAdf } from './audit/index';
import { normalizeAdf, extractAdfBody } from './audit/adf';
import { recordHistory, readHistory } from './history';

async function fetchPage(pageId) {
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`,
  );
  if (!res.ok) throw new Error(`Confluence page ${pageId} not found (HTTP ${res.status})`);
  return res.json();
}

async function fetchLabels(pageId) {
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages/${pageId}/labels`,
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results || []).map((l) => l.name);
}

async function fetchSpacePages(spaceId, limit = 25, cursor = null) {
  const cursorParam = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/spaces/${spaceId}/pages?limit=${limit}${cursorParam}`,
  );
  if (!res.ok) throw new Error(`Confluence space ${spaceId} not found (HTTP ${res.status})`);
  return res.json();
}

function pageMeta(data, labels = [], duplicateTitle = false) {
  return {
    id: String(data.id),
    title: data.title || '',
    spaceId: data.spaceId ? String(data.spaceId) : null,
    lastModified: (data.version && data.version.createdAt) || data.createdAt || null,
    labels,
    // Orphan detection needs incoming-link data; Confluence v2 has no such
    // endpoint, so it stays unknown (null) until a v1/CQL check is added.
    isOrphan: null,
    duplicateTitle,
  };
}

async function recordHistoryPage(pageId, score, grade) {
  // Best-effort (src/history.js swallows storage failures); never throws.
  await recordHistory(kvs, pageId, score, grade);
}

function inputOf(req) {
  if (!req) return {};
  return req.payload && typeof req.payload === 'object' ? req.payload : req;
}

/** MCP tool `audit-page` + UI invoke `auditCurrentPage`. */
export async function auditPage(req) {
  const { pageId, checkLinks } = inputOf(req);
  if (!pageId) throw new Error('pageId is required');
  const data = await fetchPage(pageId);
  const labels = await fetchLabels(pageId);
  // Duplicate-title check within the space (one extra list call, capped).
  let duplicateTitle = false;
  if (data.spaceId) {
    try {
      const listing = await fetchSpacePages(String(data.spaceId), 100);
      const same = (listing.results || []).filter(
        (p) => p.title === data.title && String(p.id) !== String(pageId),
      );
      duplicateTitle = same.length > 0;
    } catch (e) {
      console.warn(`duplicate-title check failed: ${e.message}`);
    }
  }
  const adf = extractAdfBody(data.body);
  const report = await auditAdf(adf, pageMeta(data, labels, duplicateTitle), {
    checkLinksFlag: checkLinks !== false,
    fetchImpl: fetch,
    siteHost: null, // host is derived by the caller when known
  });
  await recordHistoryPage(pageId, report.score, report.grade);
  return report;
}

/** MCP tool `audit-space`: paginated per-page summaries, no link checks. */
export async function auditSpace(req) {
  const { spaceId, limit, cursor } = inputOf(req);
  if (!spaceId) throw new Error('spaceId is required');
  const pageLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 25);
  const listing = await fetchSpacePages(String(spaceId), pageLimit, cursor || null);
  const summaries = [];
  for (const p of listing.results || []) {
    try {
      const data = await fetchPage(String(p.id));
      const adf = extractAdfBody(data.body);
      const report = await auditAdf(adf, pageMeta(data, [], false), {
        checkLinksFlag: false,
        fetchImpl: null,
      });
      // Space audits count as audits too: record each page so its history
      // (get-audit-history) shows them, same as a direct audit-page call.
      await recordHistoryPage(String(p.id), report.score, report.grade);
      summaries.push({
        pageId: String(p.id),
        title: p.title,
        score: report.score,
        grade: report.grade,
        topFindings: report.findings.filter((f) => f.severity !== 'info').slice(0, 3),
      });
    } catch (e) {
      summaries.push({ pageId: String(p.id), title: p.title, error: e.message });
    }
  }
  return {
    spaceId: String(spaceId),
    pages: summaries,
    nextCursor: (listing._links && listing._links.next) || null,
  };
}

/** MCP tool `get-page-structure`. */
export async function getPageStructure(req) {
  const { pageId } = inputOf(req);
  if (!pageId) throw new Error('pageId is required');
  const data = await fetchPage(pageId);
  const adf = extractAdfBody(data.body);
  const page = normalizeAdf(adf, pageMeta(data));
  return {
    pageId: page.id,
    title: page.title,
    headings: page.headings,
    wordCount: page.wordCount,
    sentenceCount: page.sentenceCount,
    mediaCount: page.media.length,
    links: page.links,
  };
}

/** MCP tool `list-space-pages`. */
export async function listSpacePages(req) {
  const { spaceId, limit } = inputOf(req);
  if (!spaceId) throw new Error('spaceId is required');
  const pageLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);
  const listing = await fetchSpacePages(String(spaceId), pageLimit);
  return {
    spaceId: String(spaceId),
    pages: (listing.results || []).map((p) => ({
      id: String(p.id),
      title: p.title,
      lastModified: (p.version && p.version.createdAt) || p.createdAt || null,
    })),
    nextCursor: (listing._links && listing._links.next) || null,
  };
}

/** MCP tool `get-audit-history`. */
export async function getAuditHistory(req) {
  const { pageId } = inputOf(req);
  if (!pageId) throw new Error('pageId is required');
  const history = await readHistory(kvs, pageId);
  return { pageId: String(pageId), history };
}

// ---- UI resolver (called from the Confluence UI via @forge/bridge invoke) ----

const resolver = new Resolver();
resolver.define('auditCurrentPage', async ({ payload }) => auditPage(payload || {}));
resolver.define('getHistory', async ({ payload }) => getAuditHistory(payload || {}));
resolver.define('listSpacePages', async ({ payload }) => listSpacePages(payload || {}));

export const uiResolver = resolver.getDefinitions();
