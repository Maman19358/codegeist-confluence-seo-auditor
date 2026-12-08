// Local tests for the pure audit core (no Forge needed).
// Run: npm test   (node --test test/)
const test = require('node:test');
const assert = require('node:assert/strict');

const { countSyllables, analyzeText, fleschReadingEase, fleschKincaidGrade } = require('../src/audit/readability');
const { walkAdf, normalizeAdf, extractAdfBody, unwrapAdfDoc, parseAdfValue } = require('../src/audit/adf');
const { classifyLink, isGenericAnchor, checkLinks } = require('../src/audit/links');
const { WEIGHTS, scorePage } = require('../src/audit/score');
const { auditPage, auditAdf } = require('../src/audit/index');

// ---- sample ADF docs -------------------------------------------------------

function goodDoc() {
  const sentence = 'Brewing great coffee at home is easy when you follow a few simple steps. ';
  const body = sentence.repeat(40); // ~560 words of simple text
  return {
    type: 'doc', version: 1,
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'How to Brew Great Coffee at Home' }] },
      { type: 'paragraph', content: [{ type: 'text', text: body }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Pick fresh beans' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Start with fresh beans from ' },
          { type: 'text', text: 'our roaster guide', marks: [{ type: 'link', attrs: { href: 'https://ok.example.com/beans' } }] },
          { type: 'text', text: ' and see the ' },
          { type: 'text', text: 'grinding notes', marks: [{ type: 'link', attrs: { href: '/wiki/spaces/COFFEE/pages/2' } }] },
          { type: 'text', text: '.' },
        ],
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Grind just before brewing' }] },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: { type: 'file', alt: 'A bag of fresh coffee beans' } }] },
    ],
  };
}

function goodMeta() {
  return {
    id: '123', title: 'How to Brew Great Coffee at Home: A Beginner Guide',
    spaceId: 'COFFEE', lastModified: new Date().toISOString(),
    labels: ['coffee'], isOrphan: false, duplicateTitle: false,
  };
}

function brokenDoc() {
  return {
    type: 'doc', version: 1,
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Stuff' }] },
      { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'More stuff' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Short page. ' },
          { type: 'text', text: 'click here', marks: [{ type: 'link', attrs: { href: 'https://gone.example.com/dead' } }] },
          { type: 'text', text: ' and ' },
          { type: 'text', text: 'this one', marks: [{ type: 'link', attrs: { href: 'https://gone.example.com/alsodead' } }] },
          { type: 'text', text: '.' },
        ],
      },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: { type: 'file' } }] },
    ],
  };
}

function brokenMeta() {
  const threeYearsAgo = new Date(Date.now() - 3 * 365 * 24 * 60 * 60 * 1000).toISOString();
  return {
    id: '999', title: 'Stuff', spaceId: 'COFFEE', lastModified: threeYearsAgo,
    labels: [], isOrphan: true, duplicateTitle: true,
  };
}

function stubFetch(url, opts = {}) {
  const method = opts.method || 'GET';
  if (url.includes('head405.example.com')) {
    return Promise.resolve(method === 'HEAD' ? { status: 405, ok: false } : { status: 200, ok: true });
  }
  if (url.includes('ok.example.com')) return Promise.resolve({ status: 200, ok: true });
  if (url.includes('gone.example.com')) return Promise.resolve({ status: 404, ok: false });
  return Promise.reject(new Error('network down'));
}

// ---- readability -----------------------------------------------------------

test('syllable counter', () => {
  assert.equal(countSyllables('beautiful'), 3);
  assert.equal(countSyllables('reading'), 2);
  assert.equal(countSyllables('the'), 1);
  assert.equal(countSyllables('syllable'), 3);
  assert.equal(countSyllables('table'), 2);
  assert.equal(countSyllables(''), 0);
});

test('flesch on a trivial sentence', () => {
  const text = 'The cat sat on the mat.';
  const { words, sentences, syllables } = analyzeText(text);
  assert.equal(words, 6);
  assert.equal(sentences, 1);
  assert.equal(syllables, 6);
  // 206.835 - 1.015*6 - 84.6*1 = 116.145
  assert.ok(Math.abs(fleschReadingEase(text) - 116.145) < 0.01);
  assert.ok(Math.abs(fleschKincaidGrade(text) - (0.39 * 6 + 11.8 * 1 - 15.59)) < 0.01);
  assert.equal(fleschReadingEase(''), null);
});

// ---- ADF walker ------------------------------------------------------------

test('walker extracts headings, links, media', () => {
  const w = walkAdf(goodDoc());
  assert.deepEqual(w.headings.map((h) => h.level), [1, 2, 2]);
  assert.equal(w.headings[0].text, 'How to Brew Great Coffee at Home');
  assert.equal(w.links.length, 2);
  assert.equal(w.links[0].href, 'https://ok.example.com/beans');
  assert.equal(w.links[0].text, 'our roaster guide');
  assert.equal(w.media.length, 1);
  assert.equal(w.media[0].alt, 'A bag of fresh coffee beans');
});

test('normalizeAdf builds the page model', () => {
  const page = normalizeAdf(goodDoc(), goodMeta());
  assert.equal(page.id, '123');
  assert.ok(page.wordCount > 500);
  assert.equal(page.sentenceCount, 41); // 40 repeated + 1 link-paragraph sentence
  // (headings carry no terminator, so they merge into the first segment)
  assert.equal(page.links.length, 2);
});

// ---- links -----------------------------------------------------------------

test('link classification', () => {
  assert.equal(classifyLink('/wiki/spaces/X/pages/1'), 'internal');
  assert.equal(classifyLink('#section'), 'internal');
  assert.equal(classifyLink('https://other.com/page'), 'external');
  assert.equal(classifyLink('https://myteam.atlassian.net/wiki/x', 'myteam.atlassian.net'), 'internal');
  assert.equal(classifyLink('mailto:a@b.com'), 'other');
  assert.equal(classifyLink('relative/page'), 'internal');
});

test('generic anchor detection', () => {
  assert.equal(isGenericAnchor('click here'), true);
  assert.equal(isGenericAnchor('Click Here'), true);
  assert.equal(isGenericAnchor('our roaster guide'), false);
});

test('checkLinks with stub fetch (ok / broken / error / 405 retry)', async () => {
  const links = [
    { href: 'https://ok.example.com/a', text: 'a' },
    { href: 'https://gone.example.com/b', text: 'b' },
    { href: 'https://down.example.com/c', text: 'c' },
    { href: 'https://head405.example.com/d', text: 'd' },
  ];
  const res = await checkLinks(links, stubFetch, { concurrency: 2, timeoutMs: 2000 });
  assert.deepEqual(res.map((r) => r.status), ['ok', 'broken', 'error', 'ok']);
  assert.equal(res[1].httpStatus, 404);
});

// ---- scoring ---------------------------------------------------------------

test('weights sum to 1', () => {
  const sum = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('perfect page scores high, broken page scores low', () => {
  const good = scorePage(normalizeAdf(goodDoc(), goodMeta()), [
    { href: 'https://ok.example.com/beans', status: 'ok', httpStatus: 200 },
  ]);
  assert.ok(good.score >= 85, `good page scored ${good.score}`);
  assert.equal(good.grade, 'Excellent');

  const bad = scorePage(normalizeAdf(brokenDoc(), brokenMeta()), [
    { href: 'https://gone.example.com/dead', status: 'broken', httpStatus: 404 },
    { href: 'https://gone.example.com/alsodead', status: 'broken', httpStatus: 404 },
  ]);
  assert.ok(bad.score < 60, `broken page scored ${bad.score}`);
  assert.equal(bad.grade, 'Needs work'); // bad, but its 10 simple words read easily
  const messages = bad.findings.map((f) => f.message).join(' | ');
  assert.ok(messages.includes('no H1'), 'flags missing H1');
  assert.ok(messages.includes('broken link'), 'flags broken links');
  assert.ok(messages.includes('no alt text'), 'flags missing alt text');
  assert.ok(messages.includes('Orphan'), 'flags orphan page');
});

// ---- end-to-end audit ------------------------------------------------------

test('auditAdf end-to-end with stub fetch', async () => {
  const report = await auditAdf(goodDoc(), goodMeta(), {
    fetchImpl: stubFetch, siteHost: 'myteam.atlassian.net',
  });
  assert.ok(report.score >= 85);
  assert.equal(report.stats.links.external, 1);
  assert.equal(report.stats.links.broken, 0);
  assert.equal(report.stats.links.internal, 1);
  assert.ok(report.checkedAt);
  assert.ok(Array.isArray(report.recommendations));
});

test('auditAdf marks external links unchecked without fetch', async () => {
  const report = await auditAdf(brokenDoc(), brokenMeta(), { fetchImpl: null });
  assert.ok(report.findings.some((f) => f.message.includes('not checked')));
});

// ---- Confluence API v2 body envelope (regression: 9 Dec 2026 live bug) ----
// Live: Claude via MCP audited "Test Audit Page" (pageId 1507329) and got
// 50/100 "Needs work", "page is empty (0 words)", although the page has
// ~149 words, H1 + H2 + 3 paragraphs + 1 link. Root cause: the v2 API wraps
// every body format in { representation, value }, and the handlers passed
// data.body.atlas_doc_format (the ENVELOPE) to auditAdf as if it were the
// ADF doc. The walker sees no `type`/`content` on the envelope and collects
// nothing. extractAdfBody() must unwrap `.value` first.

// The exact Test Audit Page content (verified live 9 Dec 2026, published):
// H1 "Testing the SEO Auditor", audit-description paragraph, H2 "How the
// audit works", how-it-works paragraph, closing paragraph with a link
// "Forge documentation" -> https://developer.atlassian.com/platform/forge/.
// Word count of this reconstruction: 152 (live page: ~149; the exact live
// wording differs by a few words, but every dimension score matches).
function testAuditPageAdf() {
  return {
    type: 'doc', version: 1,
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Testing the SEO Auditor' }] },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'This page is a test page for the Confluence SEO and Readability Auditor. The auditor is a Forge app that checks how well a Confluence page is written. It looks at headings, links, images, and readability, and then it gives the page a score. A high score means the page is easy to read and easy to find, while a low score means the page needs work.' }],
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'How the audit works' }] },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'The audit reads the page content and measures seven parts of the page. These parts are the heading structure, the title length, the links, the readability, the media, and the health of the page. Each part gets its own score, and the final score is a weighted average of all seven parts. The report also lists the top findings, so you know exactly what to fix first.' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'You can read the official guide in the ' },
          { type: 'text', text: 'Forge documentation', marks: [{ type: 'link', attrs: { href: 'https://developer.atlassian.com/platform/forge/' } }] },
          { type: 'text', text: '.' },
        ],
      },
    ],
  };
}

// Real shape of GET /wiki/api/v2/pages/{id}?body-format=atlas_doc_format.
// CRITICAL (found 9 Dec 2026, second diagnosis): `value` is a JSON STRING
// holding the ADF doc, NOT a nested object — confirmed by the Confluence
// API skill reference ("parse it again: jq '.body.atlas_doc_format.value
// | fromjson'"), the leanzero Forge skill ("value is a *stringified* JSON
// tree. JSON.parse it before traversing") and the Atlassian developer
// forum. The 1f66ba32 fix unwrapped `.value` but only handled the object
// form, so live still read the page as empty — its fixture used an object
// value, which is why `npm test` passed while live failed. This fixture
// uses the real string form; the object form is kept only as a tolerance
// case in the extractAdfBody tests below.
function testAuditPageV2Response() {
  return {
    id: '1507329',
    title: 'Test Audit Page',
    spaceId: '~71202097f428dda9434ff7b79c3df10bb3bede',
    version: { createdAt: new Date().toISOString() },
    body: {
      atlas_doc_format: {
        representation: 'atlas_doc_format',
        value: JSON.stringify(testAuditPageAdf()),
      },
    },
  };
}

test('extractAdfBody unwraps the Confluence v2 body envelope', () => {
  const doc = testAuditPageAdf();
  const body = { atlas_doc_format: { representation: 'atlas_doc_format', value: doc } };
  assert.strictEqual(extractAdfBody(body), doc);
});

test('extractAdfBody passes a raw ADF doc through', () => {
  const doc = testAuditPageAdf();
  assert.strictEqual(extractAdfBody({ atlas_doc_format: doc }), doc);
});

test('extractAdfBody returns null for missing/empty body', () => {
  assert.equal(extractAdfBody(null), null);
  assert.equal(extractAdfBody(undefined), null);
  assert.equal(extractAdfBody({}), null);
  assert.equal(extractAdfBody({ atlas_doc_format: null }), null);
  assert.equal(extractAdfBody({ atlas_doc_format: { representation: 'atlas_doc_format' } }), null);
});

// ---- v2 `value` is a JSON STRING (second diagnosis, 9 Dec 2026) ----
// The live API returns value as a stringified ADF doc. The 1f66ba32 fix
// unwrapped `.value` but only accepted the object form, so a string value
// fell through to null and live still audited 50/100 "empty (0 words)".

test('parseAdfValue handles objects, JSON strings, and garbage', () => {
  const doc = testAuditPageAdf();
  assert.strictEqual(parseAdfValue(doc), doc);
  assert.deepEqual(parseAdfValue(JSON.stringify(doc)), doc);
  assert.equal(parseAdfValue('{not json'), null);
  assert.equal(parseAdfValue('"just a string"'), null);
  assert.equal(parseAdfValue(42), null);
  assert.equal(parseAdfValue(null), null);
});

test('extractAdfBody parses a stringified ADF value (real v2 shape)', () => {
  const doc = testAuditPageAdf();
  const body = { atlas_doc_format: { representation: 'atlas_doc_format', value: JSON.stringify(doc) } };
  assert.deepEqual(extractAdfBody(body), doc);
});

test('extractAdfBody returns null for an unparseable string value', () => {
  const body = { atlas_doc_format: { representation: 'atlas_doc_format', value: '{broken json' } };
  assert.equal(extractAdfBody(body), null);
});

test('walker sees nothing in a raw v2 envelope with STRING value (live mechanism)', () => {
  // This is what the live handlers saw before BOTH fixes: the envelope
  // (with its stringified value) has no `type`/`content` the walker reads.
  const envelope = { representation: 'atlas_doc_format', value: JSON.stringify(testAuditPageAdf()) };
  const w = walkAdf(envelope);
  assert.equal(w.headings.length, 0);
  assert.equal(w.paragraphs.length, 0);
  assert.equal(w.links.length, 0);
});

test('normalizeAdf unwraps a stringified envelope value passed directly', () => {
  const envelope = { representation: 'atlas_doc_format', value: JSON.stringify(testAuditPageAdf()) };
  const page = normalizeAdf(envelope, { id: '1507329', title: 'Test Audit Page' });
  assert.equal(page.wordCount, 152);
  assert.deepEqual(page.headings.map((h) => h.level), [1, 2]);
  assert.equal(page.links.length, 1);
});

test('normalizeAdf handles a bare stringified ADF doc', () => {
  const page = normalizeAdf(JSON.stringify(testAuditPageAdf()), { id: '1507329', title: 'Test Audit Page' });
  assert.equal(page.wordCount, 152);
  assert.equal(page.links.length, 1);
});

test('unwrapAdfDoc parses string forms', () => {
  const doc = testAuditPageAdf();
  assert.deepEqual(unwrapAdfDoc(JSON.stringify(doc)), doc);
  assert.deepEqual(
    unwrapAdfDoc({ representation: 'atlas_doc_format', value: JSON.stringify(doc) }),
    doc,
  );
  assert.equal(unwrapAdfDoc('{broken'), null);
});

test('walker sees nothing in a raw v2 envelope (the bug mechanism)', () => {
  // The envelope has no `type`/`content`, so the walker collects nothing.
  // This is why the envelope must never reach the walker un-unwrapped.
  const envelope = { representation: 'atlas_doc_format', value: testAuditPageAdf() };
  const w = walkAdf(envelope);
  assert.equal(w.headings.length, 0);
  assert.equal(w.paragraphs.length, 0);
  assert.equal(w.links.length, 0);
});

test('normalizeAdf unwraps a v2 envelope passed directly', () => {
  const envelope = { representation: 'atlas_doc_format', value: testAuditPageAdf() };
  const page = normalizeAdf(envelope, { id: '1507329', title: 'Test Audit Page' });
  assert.equal(page.wordCount, 152);
  assert.deepEqual(page.headings.map((h) => h.level), [1, 2]);
  assert.equal(page.links.length, 1);
});

test('unwrapAdfDoc returns non-envelope docs unchanged', () => {
  const doc = testAuditPageAdf();
  assert.strictEqual(unwrapAdfDoc(doc), doc);
  assert.equal(unwrapAdfDoc(null), null);
});

test('regression: Test Audit Page (1507329) via v2 response scores 90 Excellent', async () => {
  const data = testAuditPageV2Response();
  // This is exactly what the Forge handlers now do:
  const adf = extractAdfBody(data.body);
  const meta = {
    id: String(data.id), title: data.title, spaceId: data.spaceId,
    lastModified: data.version.createdAt, labels: [], isOrphan: null, duplicateTitle: false,
  };
  // Live run checks the Forge docs link with HEAD; it returns 200.
  const forgeOkFetch = () => Promise.resolve({ status: 200, ok: true });
  const report = await auditAdf(adf, meta, { fetchImpl: forgeOkFetch, siteHost: 'mrusmana467.atlassian.net' });

  assert.equal(report.score, 90, `expected 90, got ${report.score}`);
  assert.equal(report.grade, 'Excellent');
  assert.equal(report.stats.wordCount, 152);
  assert.deepEqual(report.stats.links, { total: 1, internal: 0, external: 1, broken: 0 });
  assert.equal(report.stats.headings, 2);
  assert.equal(report.stats.media, 0);
  assert.deepEqual(
    Object.fromEntries(Object.entries(report.dimensions).map(([k, d]) => [k, d.score])),
    { headings: 100, titleLength: 68, links: 100, readability: 100, media: 70, pageHealth: 90 },
  );
  assert.ok(!report.findings.some((f) => f.message.includes('no body text') || f.message.includes('no headings')));
});
