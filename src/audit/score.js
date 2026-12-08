// 7-dimension scoring — deterministic, no LLM.
// Each dimension returns { score: 0-100, findings: [...] }.
// Overall score = weighted sum, rounded. Grade: 90+ Excellent, 75-89 Good,
// 50-74 Needs work, <50 Poor.

const { fleschReadingEase, fleschKincaidGrade, fleschToScore } = require('./readability');
const { isGenericAnchor } = require('./links');

const WEIGHTS = {
  headings: 0.2,
  titleLength: 0.15,
  links: 0.2,
  readability: 0.15,
  media: 0.1,
  pageHealth: 0.2,
};

function finding(severity, dimension, message, recommendation) {
  return { severity, dimension, message, recommendation };
}

function scoreHeadings(page) {
  const findings = [];
  let score = 100;
  const h1s = page.headings.filter((h) => h.level === 1);
  if (page.headings.length === 0) {
    score = 30;
    findings.push(finding('error', 'headings', 'Page has no headings at all.',
      'Add at least one H1 and H2 subheadings so the page is scannable.'));
    return { score, findings };
  }
  if (h1s.length === 0) {
    score -= 40;
    findings.push(finding('error', 'headings', 'Page has no H1 heading.',
      'Add exactly one H1 as the page title.'));
  } else if (h1s.length > 1) {
    score -= 25;
    findings.push(finding('warn', 'headings', `Page has ${h1s.length} H1 headings (expected exactly 1).`,
      'Keep a single H1; demote the others to H2.'));
  }
  // Skipped levels: H1 -> H3, H2 -> H4, ...
  let prev = 0;
  let skips = 0;
  for (const h of page.headings) {
    if (prev > 0 && h.level > prev + 1) skips += 1;
    prev = h.level;
  }
  if (skips > 0) {
    score -= Math.min(30, skips * 15);
    findings.push(finding('warn', 'headings', `Heading levels skip ${skips} time(s) (e.g. H1 followed by H3).`,
      'Nest headings in order: H1, then H2, then H3 — never jump a level.'));
  }
  const empty = page.headings.filter((h) => !h.text).length;
  if (empty > 0) {
    score -= 10;
    findings.push(finding('warn', 'headings', `${empty} empty heading(s).`,
      'Remove empty headings or give them text.'));
  }
  return { score: Math.max(0, score), findings };
}

function scoreTitleLength(page) {
  const findings = [];
  // 50% title length, 50% body length.
  let titleScore = 100;
  const len = (page.title || '').length;
  if (len === 0) {
    titleScore = 0;
    findings.push(finding('error', 'titleLength', 'Page has no title.',
      'Give the page a descriptive title of about 50-60 characters.'));
  } else if (len < 30) {
    titleScore = 60;
    findings.push(finding('warn', 'titleLength', `Title is short (${len} characters).`,
      'Expand the title to about 50-60 characters so it describes the page.'));
  } else if (len > 70) {
    titleScore = 60;
    findings.push(finding('warn', 'titleLength', `Title is long (${len} characters).`,
      'Shorten the title to about 50-60 characters.'));
  }
  let lengthScore = 100;
  const words = page.wordCount || 0;
  if (words === 0) {
    lengthScore = 0;
    findings.push(finding('error', 'titleLength', 'Page has no body text.',
      'Add body content to the page.'));
  } else if (words < 100) {
    lengthScore = 40;
    findings.push(finding('warn', 'titleLength', `Page is very short (${words} words).`,
      'Expand the content to at least 300 words, or merge it into a parent page.'));
  } else if (words < 300) {
    lengthScore = 75;
    findings.push(finding('info', 'titleLength', `Page is short (${words} words).`,
      'Consider expanding thin pages to 300+ words with examples.'));
  } else if (words > 3000 && page.headings.filter((h) => h.level >= 2).length < 3) {
    lengthScore = 70;
    findings.push(finding('warn', 'titleLength', `Page is long (${words} words) with few subheadings.`,
      'Break long pages into sections with H2 subheadings.'));
  }
  return { score: Math.round(titleScore * 0.5 + lengthScore * 0.5), findings };
}

function scoreLinks(page, linkResults) {
  const findings = [];
  let score = 100;
  const links = page.links || [];
  if (links.length === 0) {
    findings.push(finding('info', 'links', 'Page has no links.',
      'Link to related pages so readers can navigate the space.'));
    return { score: 70, findings };
  }
  // Generic anchor text.
  const generic = links.filter((l) => isGenericAnchor(l.text));
  if (generic.length > 0) {
    score -= Math.min(30, generic.length * 10);
    findings.push(finding('warn', 'links', `${generic.length} link(s) use generic anchor text ("${generic[0].text}").`,
      'Describe the destination in the link text instead of "click here".'));
  }
  // Duplicate destinations.
  const seen = new Map();
  let dups = 0;
  for (const l of links) {
    const c = (seen.get(l.href) || 0) + 1;
    seen.set(l.href, c);
    if (c === 2) dups += 1;
  }
  if (dups > 0) {
    score -= Math.min(15, dups * 5);
    findings.push(finding('info', 'links', `${dups} duplicate link destination(s).`,
      'Remove repeated links to the same destination.'));
  }
  // Checked results (external links only).
  if (linkResults) {
    const checked = linkResults.filter((r) => r.status !== 'unchecked');
    const broken = checked.filter((r) => r.status === 'broken');
    const errored = checked.filter((r) => r.status === 'error');
    if (broken.length > 0) {
      score -= Math.min(60, broken.length * 15);
      findings.push(finding('error', 'links', `${broken.length} broken link(s): ${broken.slice(0, 3).map((b) => b.href).join(', ')}${broken.length > 3 ? '…' : ''}`,
        'Fix or remove broken links.'));
    }
    if (errored.length > 0) {
      findings.push(finding('warn', 'links', `${errored.length} link(s) could not be checked (network error / timeout).`,
        'Re-run the audit; if a link stays unreachable, verify it manually.'));
    }
    const unchecked = linkResults.filter((r) => r.status === 'unchecked').length;
    if (unchecked > 0) {
      score = Math.min(score, 85);
      findings.push(finding('info', 'links', `${unchecked} link(s) were not checked in this run (cap reached).`,
        'Re-run the audit to check the remaining links.'));
    }
  } else {
    score = Math.min(score, 90);
    findings.push(finding('info', 'links', 'External links were not checked in this run.',
      'Run the audit with link checking enabled to catch broken links.'));
  }
  return { score: Math.max(0, score), findings };
}

function scoreReadability(page) {
  const findings = [];
  if (!page.text || page.wordCount === 0) {
    findings.push(finding('error', 'readability', 'No readable text on the page.',
      'Add body content to the page.'));
    return { score: 0, findings };
  }
  const fre = fleschReadingEase(page.text);
  const grade = fleschKincaidGrade(page.text);
  let score = fleschToScore(fre);
  if (grade !== null && grade > 16) {
    score = Math.max(0, score - 10);
    findings.push(finding('warn', 'readability', `Reading level is very high (Flesch-Kincaid grade ${grade.toFixed(1)}).`,
      'Use shorter sentences and simpler words for a general audience.'));
  } else if (fre !== null && fre < 50) {
    findings.push(finding('warn', 'readability', `Text is hard to read (Flesch Reading Ease ${fre.toFixed(1)}).`,
      'Shorten sentences (aim for ~20 words) and prefer plain words.'));
  } else {
    findings.push(finding('info', 'readability', `Text reads well (Flesch Reading Ease ${fre.toFixed(1)}).`,
      'Keep sentences short and plain.'));
  }
  return { score, findings };
}

function scoreMedia(page) {
  const findings = [];
  const media = page.media || [];
  if (media.length === 0) {
    findings.push(finding('info', 'media', 'Page has no images or media.',
      'Add a diagram or screenshot where it helps understanding.'));
    return { score: 70, findings };
  }
  let score = 100;
  const noAlt = media.filter((m) => !m.alt);
  if (noAlt.length > 0) {
    score -= Math.min(60, noAlt.length * 20);
    findings.push(finding('error', 'media', `${noAlt.length} image(s) have no alt text.`,
      'Add alt text describing each image for accessibility and SEO.'));
  }
  const noCaption = media.filter((m) => m.caption === null || m.caption === undefined);
  if (noCaption.length > 0 && noAlt.length === 0) {
    score -= Math.min(15, noCaption.length * 5);
    findings.push(finding('info', 'media', `${noCaption.length} image(s) have no caption.`,
      'Add captions to explain what each image shows.'));
  }
  return { score: Math.max(0, score), findings };
}

function monthsSince(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 30.44);
}

function scorePageHealth(page) {
  const findings = [];
  let score = 100;
  const age = monthsSince(page.lastModified);
  if (age === null) {
    findings.push(finding('info', 'pageHealth', 'Last-modified date is unknown.',
      'Check that the page content is still current.'));
  } else if (age > 24) {
    score -= 40;
    findings.push(finding('warn', 'pageHealth', `Page was last updated ${Math.floor(age)} months ago.`,
      'Review the page and update or archive it.'));
  } else if (age > 12) {
    score -= 25;
    findings.push(finding('warn', 'pageHealth', `Page was last updated ${Math.floor(age)} months ago.`,
      'Review the page for outdated information.'));
  }
  if (page.isOrphan === true) {
    score -= 25;
    findings.push(finding('warn', 'pageHealth', 'Orphan page: no other page links to it.',
      'Link to this page from a parent or index page.'));
  } else if (page.isOrphan === null) {
    findings.push(finding('info', 'pageHealth', 'Orphan status could not be determined.',
      'Link the page into the space navigation if it is not reachable.'));
  }
  if (page.duplicateTitle) {
    score -= 20;
    findings.push(finding('warn', 'pageHealth', 'Another page in this space has the same title.',
      'Make the title unique so search and links stay unambiguous.'));
  }
  if (!page.labels || page.labels.length === 0) {
    score -= 10;
    findings.push(finding('info', 'pageHealth', 'Page has no labels.',
      'Add labels so the page is findable by topic.'));
  }
  return { score: Math.max(0, score), findings };
}

function gradeFor(score) {
  if (score >= 90) return 'Excellent';
  if (score >= 75) return 'Good';
  if (score >= 50) return 'Needs work';
  return 'Poor';
}

/**
 * Score a normalized page model.
 * @param {object} page normalized page (see adf.normalizeAdf)
 * @param {Array|null} linkResults results from links.checkLinks, or null if not checked
 * @returns {{score:number, grade:string, dimensions:object, findings:Array}}
 */
function scorePage(page, linkResults = null) {
  const dimensions = {
    headings: scoreHeadings(page),
    titleLength: scoreTitleLength(page),
    links: scoreLinks(page, linkResults),
    readability: scoreReadability(page),
    media: scoreMedia(page),
    pageHealth: scorePageHealth(page),
  };
  let total = 0;
  for (const [key, dim] of Object.entries(dimensions)) total += dim.score * WEIGHTS[key];
  const score = Math.round(total);
  const findings = Object.values(dimensions)
    .flatMap((d) => d.findings)
    .sort((a, b) => ({ error: 0, warn: 1, info: 2 })[a.severity] - ({ error: 0, warn: 1, info: 2 })[b.severity]);
  const recommendations = findings
    .filter((f) => f.severity !== 'info')
    .map((f) => f.recommendation);
  return {
    score,
    grade: gradeFor(score),
    dimensions: Object.fromEntries(
      Object.entries(dimensions).map(([k, d]) => [k, { score: d.score, weight: WEIGHTS[k] }]),
    ),
    findings,
    recommendations: [...new Set(recommendations)],
  };
}

module.exports = { WEIGHTS, scorePage, gradeFor, scoreHeadings, scoreTitleLength, scoreLinks, scoreReadability, scoreMedia, scorePageHealth };
