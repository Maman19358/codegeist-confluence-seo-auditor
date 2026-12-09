// Audit history (KVS) — pure logic, no Forge imports, so it is unit-testable.
// The Forge handlers in src/index.js pass the real @forge/kvs store; the
// tests pass an in-memory fake with the same async get/set shape.
//
// Contract (what get-audit-history must return for a page audited live):
// every audit-page call — and every page successfully audited by
// audit-space — appends { score, grade, checkedAt } under the key
// `audit-history:<pageId>`, newest last, capped at the 20 most recent.
// A storage failure must never fail the audit itself (best-effort).

const HISTORY_PREFIX = 'audit-history:';
const HISTORY_MAX = 20;

function historyKey(pageId) {
  return `${HISTORY_PREFIX}${String(pageId)}`;
}

/**
 * Append one audit result to the page's history.
 * @param {object} store async { get(key), set(key, value) } (KVS-compatible)
 * @param {string} pageId
 * @param {number} score 0-100
 * @param {string} grade Excellent / Good / Needs work / Poor
 * @param {number} [max] entries kept (default 20)
 * @returns {Promise<boolean>} true when stored, false when storage failed
 */
async function recordHistory(store, pageId, score, grade, max = HISTORY_MAX) {
  try {
    const existing = (await store.get(historyKey(pageId))) || [];
    const list = Array.isArray(existing) ? existing : [];
    const next = [...list, { score, grade, checkedAt: new Date().toISOString() }].slice(-max);
    await store.set(historyKey(pageId), next);
    return true;
  } catch (e) {
    // History is best-effort; a storage failure must not fail the audit.
    console.warn(`history store failed for page ${pageId}: ${e.message}`);
    return false;
  }
}

/**
 * Read a page's stored audit history (oldest first, [] when none).
 * @param {object} store async { get(key) } (KVS-compatible)
 * @param {string} pageId
 * @returns {Promise<Array<{score:number,grade:string,checkedAt:string}>>}
 */
async function readHistory(store, pageId) {
  try {
    const history = (await store.get(historyKey(pageId))) || [];
    return Array.isArray(history) ? history : [];
  } catch (e) {
    console.warn(`history read failed for page ${pageId}: ${e.message}`);
    return [];
  }
}

module.exports = { historyKey, recordHistory, readHistory, HISTORY_MAX };
