// Readability — pure arithmetic, no LLM. Flesch Reading Ease + Flesch-Kincaid.
// All functions are dependency-free so they can run in Forge functions and
// in plain node tests alike.

/**
 * Count syllables in a single word (heuristic: vowel groups, silent-e rule).
 * @param {string} word
 * @returns {number} >= 1 for any non-empty word, 0 for empty input
 */
function countSyllables(word) {
  if (!word) return 0;
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length === 0) return 0;
  if (w.length <= 3) return 1;
  // Remove a trailing silent "e" (but keep "le" endings like "table", "syllable").
  let core = w;
  if (core.endsWith('e') && !core.endsWith('le')) core = core.slice(0, -1);
  // Count vowel groups (a e i o u y). A trailing "le" keeps its "e", which
  // already forms its own vowel group ("table" -> "a","e" = 2), so no
  // extra adjustment is needed for it.
  const groups = core.match(/[aeiouy]+/g);
  const count = groups ? groups.length : 0;
  return Math.max(1, count);
}

/**
 * Split plain text into words / sentences and count syllables.
 * @param {string} text
 * @returns {{words:number, sentences:number, syllables:number}}
 */
function analyzeText(text) {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { words: 0, sentences: 0, syllables: 0 };
  const words = clean.split(' ').filter(Boolean);
  // A sentence ends at . ! ? (including multiples). Text with no terminator
  // counts as a single sentence.
  const segments = clean.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const sentences = Math.max(1, segments.length);
  let syllables = 0;
  for (const w of words) syllables += countSyllables(w);
  return { words: words.length, sentences, syllables };
}

/**
 * Flesch Reading Ease: 206.835 - 1.015*(words/sentences) - 84.6*(syllables/words).
 * Higher = easier. Standard bands: 90-100 very easy, 60-70 standard,
 * 30-50 difficult, 0-30 very difficult. Can exceed 0-100 for extreme texts.
 * @returns {number|null} null when the text is empty
 */
function fleschReadingEase(text) {
  const { words, sentences, syllables } = analyzeText(text);
  if (words === 0) return null;
  return 206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words);
}

/**
 * Flesch-Kincaid Grade Level: 0.39*(words/sentences) + 11.8*(syllables/words) - 15.59.
 * @returns {number|null} null when the text is empty
 */
function fleschKincaidGrade(text) {
  const { words, sentences, syllables } = analyzeText(text);
  if (words === 0) return null;
  return 0.39 * (words / sentences) + 11.8 * (syllables / words) - 15.59;
}

/** Map a raw Flesch Reading Ease value to a 0-100 dimension score. */
function fleschToScore(fre) {
  if (fre === null) return 0;
  if (fre >= 60) return 100;
  if (fre >= 50) return 80;
  if (fre >= 30) return 60;
  if (fre >= 0) return 40;
  return 20;
}

module.exports = { countSyllables, analyzeText, fleschReadingEase, fleschKincaidGrade, fleschToScore };
