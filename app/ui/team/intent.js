// Decide from the writer's own words whether a request beside a chapter or note asks for a change (Work)
// or is a question / reading request (Answer, which never touches any file).
// When uncertain, default to false (Answer): nothing is touched unless a change was asked for.

const LEADING_TAGS = /^(?:(?:@[a-z0-9_-]+|\/[a-z0-9_-]+)\s+)+/i;
const QUESTION_START = /^(?:what|why|who|whom|whose|where|when|which|how|does|do|did|is|are|was|were|has|have|had|should|shall|might|may|am|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|hasn't|haven't|hadn't|shouldn't|wouldn't|couldn't|can't|won't|what\s+if|would\s+it|could\s+it|can\s+it|will\s+it|would\s+this|could\s+this|would\s+that|could\s+that|would\s+there|could\s+there)\b/i;
const READ_ONLY_LEAD = /^(?:(?:please|now|also|then|and|ok(?:ay)?)\s+)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:tell|explain|describe|summari[sz]e|list|count|find|show|point\s+out|check|verify|compare|analy[sz]e|review|critique|evaluate|assess|read|look|consider|think|advise|help\s+me\s+(?:understand|see|find|check|think|make\s+sense)|make\s+sense\s+of|suggest\s+(?:whether|if|why|what|how)|give\s+(?:me\s+|us\s+)?(?:feedback|thoughts|notes|an?\s+opinion|a\s+summary|a\s+critique|advice|reasons|examples|an?\s+overview|a\s+list|a\s+rundown|ideas?|hints?))\b/i;

const POLITE_PREFIX = /^(?:(?:please|now|also|then|and|ok(?:ay)?|go\s+ahead\s+and|help\s+me(?:\s+to)?|let(?:'s|\s+us)|i\s+(?:want|would\s+like|need)(?:\s+you)?\s+to|(?:can|could|would|will)\s+you(?:\s+please)?)\s+)*/i;

const CHANGE_VERB = /^(?:edit|re-?write|revise|tighten|trim|cut|shorten|condense|compress|abridge|lengthen|expand|extend|elaborate|develop|flesh\s+out|fill\s+in|build\s+out|polish|sharpen|clarify|simplify|smooth|soften|strengthen|deepen|heighten|elevate|rework|rephrase|reword|recast|restructure|reorder|rearrange|reorgani[sz]e|split|merge|join|combine|move|swap|replace|substitute|change|alter|modify|adjust|update|amend|mend|fix|correct|repair|clean\s+up|tidy(?:\s+up)?|proofread|copy-?edit|format|reformat|italici[sz]e|bold|underline|capitali[sz]e|punctuate|translate|convert|adapt|paraphrase|weave\s+in|fold\s+in|work\s+in|plant|foreshadow|restore|revert|undo|add|insert|put|include|introduce|write|draft|compose|continue|finish|complete|open\s+with|begin\s+with|start\s+with|end\s+with|close\s+with|create|save|file|record|note\s+down|jot\s+down|log|remove|delete|drop|omit|take\s+out|strip(?:\s+out)?|erase|eliminate|get\s+rid\s+of|clear\s+out|trash|make)\b/i;

const TURN_INTO = /^turn\s+\S[\s\S]*?\binto\b/i;
const SAY_BETTER = /^say\s+(?:it|this|that)\s+(?:better|differently|more\s+\w+|less\s+\w+|again)\b/i;
const GIVE_CREATIVE = /^give\s+(?!me\b|us\b)(?:the\s+\w+|[a-z]+)\s+(?:a|an|more|less|better|stronger|sharper|clearer|new)\b/i;

export function asksForWork(raw) {
  let text = String(raw || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  if (!text) return false;
  text = text.replace(LEADING_TAGS, '').trim();
  if (!text) return false;
  const clauses = text.split(/(?:[.!?;\n]+|\s+—\s+|\s+--\s+)/).map((c) => c.trim()).filter(Boolean);
  for (const clause of clauses) {
    if (QUESTION_START.test(clause)) continue;
    if (READ_ONLY_LEAD.test(clause)) continue;
    const stripped = clause.replace(POLITE_PREFIX, '').trim();
    if (!stripped) continue;
    if (CHANGE_VERB.test(stripped) || TURN_INTO.test(stripped) || SAY_BETTER.test(stripped) || GIVE_CREATIVE.test(stripped)) {
      return true;
    }
  }
  return false;
}
