// Local tests for the pure audit core (no Forge needed).
// Run: npm test   (node --test test/)
const test = require('node:test');
const assert = require('node:assert/strict');

const { countSyllables, analyzeText, fleschReadingEase, fleschKincaidGrade } = require('../src/audit/readability');
const { walkAdf, normalizeAdf } = require('../src/audit/adf');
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
