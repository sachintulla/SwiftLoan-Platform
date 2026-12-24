/**
 * Which FAQ a spoken question is about (the voice assistant's `answer_faq`).
 *
 * The question can come in any of the site's languages, so it is compared with every language's copy of the FAQs. A word
 * counts for more the fewer FAQs it appears in: "the" or "है" says nothing, "documents" says almost everything. Words in
 * the FAQ's own question count three times as much as words in its answer.
 */
type Faq = { q: string; a: string };

const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2));
/** Same word, or one is the start of the other ("charge" / "charges"). */
const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
const has = (set: Set<string>, w: string) => [...set].some((x) => same(x, w));

/** Index of the best match, the same in every language's list; -1 when nothing in the question is in any FAQ. */
export function matchFaq(question: string, bundles: ReadonlyArray<ReadonlyArray<Faq>>): number {
  const asked = [...words(question)];
  let best = -1;
  let bestScore = 0;
  for (const faqs of bundles) {
    const docs = faqs.map((f) => ({ q: words(f.q), a: words(f.a) }));
    const weights = asked.map((w) => 1 / Math.max(1, docs.filter((d) => has(d.q, w) || has(d.a, w)).length) ** 2);
    docs.forEach((d, i) => {
      const score = asked.reduce((sum, w, k) => sum + (has(d.q, w) ? 3 : has(d.a, w) ? 1 : 0) * weights[k]!, 0);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
  }
  // A lone word found in half the answers is not a match.
  return bestScore >= 0.1 ? best : -1;
}
