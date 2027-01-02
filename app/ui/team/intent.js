// Decide from your own words whether a request beside a chapter or note asks for a change (Work)
// or is a question / reading request (Answer, which never touches any file).
// Rule: when in doubt it is Answer. A wrong answer costs one press; a wrong change touches your words.

const LEADING_TAGS = /^(?:(?:@[a-z0-9_-]+|\/[a-z0-9_-]+)\s+)+/i;

// Whole-prompt guards: asking for a verdict, weighing options, or asking only for text in the answer.
const IN_ANSWER = /\b(?:in\s+(?:the|your)\s+(?:answer|reply|response|chat)|don't\s+(?:change|edit|touch|modify)\s+(?:the\s+)?(?:text|chapter|file|manuscript|note))\b/i;
const DECISION_ASK = /\b(?:or\s+not|or\s+keep(?:\s+it)?|or\s+leave(?:\s+it)?|or\s+stay\b|yes\s+or\s+no|good\s+idea|bad\s+idea|worth\s+(?:it|doing|keeping|cutting)|would\s+that\b|what\s+do\s+(?:you\s+think|we\s+lose|we\s+gain)|is\s+it\s+fine|is\s+that\s+(?:better|worse|fine|ok|okay)|should\s+i)\b|,\s*(?:how|what|why|who|where|which)\s+(?:does|do|did|is|are|was|were|would|should|can|could|one|way)\b/i;

// Only a sentence that begins as a direct request to somebody overrides a trailing question mark.
// Bare "would you / would u" asks for an opinion; only "would you mind" and "would you please" are requests.
const SOFTENER = `(?:please|pls|maybe|perhaps|possibly|kindly|just|actually|simply|now|also|then|and|ok(?:ay)?|hey|hi|well|so)`;
const POLITE_REQUEST_START = new RegExp(
  `^(?:(?:${SOFTENER})\\b[\\s,]*)*(?:(?:can|could)\\s+(?:you|u)\\b|will\\s+(?:you|u)\\s+(?!be\\b)|would\\s+(?:you|u)\\s+(?:mind|please|pls)\\b|please\\b|pls\\b)`,
  'i'
);

const QUESTION_OR_NEGATION = /^(?:what|why|who|whom|whose|where|when|which|how|does|did|do\s+(?:you|u|i|we|they|not)\b|is|are|was|were|has|have|had|should|shall|might|may|am|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|hasn't|haven't|hadn't|shouldn't|wouldn't|couldn't|can't|won't|never|what\s+if|would\s+(?:you|u)\s+(?!mind\b|please\b|pls\b)|will\s+(?:you|u)\s+be\b|would\s+it|could\s+it|can\s+it|will\s+it|would\s+this|could\s+this|would\s+that|could\s+that|would\s+there|could\s+there)\b/i;

const POLITE_PREFIX = new RegExp(
  `^(?:(?:${SOFTENER}\\b[\\s,]*|go\\s+ahead\\s+and\\s+|help\\s+me(?:\\s+to)?\\s+|let(?:'s|\\s+us)\\s+|i(?:'d|\\s+would)\\s+like(?:\\s+you)?\\s+to\\s+|i\\s+(?:want|need)(?:\\s+you)?\\s+to\\s+|would\\s+(?:you|u)\\s+(?:mind|please|pls)\\s+(?:(?:${SOFTENER})\\s+)*|(?:can|could)\\s+(?:you|u)\\s+(?:(?:${SOFTENER})\\s+)*|will\\s+(?:you|u)\\s+(?!be\\b)(?:(?:${SOFTENER})\\s+)*|do\\s+(?!you\\b|u\\b|i\\b|we\\b|they\\b|not\\b)))+`,
  'i'
);

// Requests for something to read, check, explain, list, or calculate — never file changes.
const READ_ONLY_LEAD = /^(?:tell|explain|describe|summari[sz]e|list|count|find|show|point\s+out|check|verify|compare|analy[sz]e|review|critique|evaluate|assess|read|look|see|consider|think|advise|help\s+me\s+(?:understand|see|find|check|think|make\s+sense)|make\s+sense(?:\s+of)?\b|make\s+(?:me|us)\b|make\s+(?:a|an|the)\s+(?:list|timeline|table|chart|summary|outline|overview|map|breakdown|inventory|index|glossary|diagram)\b|write\s+(?:me|us)\b|give\s+(?:me|us)\b|add\s+up\b|save\s+(?:me|us)\b|start\s+with\b|put\s+(?:your|a)\s+finger\s+on\b|put\s+(?:simply|briefly|plainly|another\s+way|differently)\b|cut\s+through\b|draft\s+(?:one|two|three|four|five|\d+)\s+(?:is|was)\b|(?:finish|keep|start)\s+reading\b|work\s+in\s+progress\b|say\s+(?!it\b|this\b|that\b)|suggest\s+(?:whether|if|why|what|how)\b)\b/i;

const CHANGE_VERB = /^(?:edit|re-?write|revise|tighten|trim|cut|shorten|condense|compress|abridge|lengthen|expand|extend|elaborate|develop|flesh\s+out|fill\s+in|build\s+out|polish|sharpen|clarify|simplify|smooth|soften|strengthen|deepen|heighten|elevate|rework|rephrase|reword|recast|restructure|reorder|rearrange|reorgani[sz]e|split|merge|join|combine|move|swap|replace|substitute|change|alter|modify|adjust|update|amend|mend|fix|correct|repair|clean\s+up|tidy(?:\s+up)?|proofread|copy-?edit|format|reformat|italici[sz]e|bold|underline|capitali[sz]e|punctuate|translate|convert|adapt|paraphrase|weave\s+in|fold\s+in|work\s+in\s+(?:a|an|the|this|that|some|more|his|their|my|our)\b|plant|foreshadow|restore|revert|undo|add|insert|put|include|introduce|write|draft|compose|continue|finish|complete|end\s+with|close\s+with|create|save|file|record|note\s+down|jot\s+down|log|remove|delete|drop|omit|take\s+out|strip(?:\s+out)?|erase|eliminate|get\s+rid\s+of|clear\s+out|trash|make)\b/i;

const CHANGE_GERUND = /^(?:editing|re-?writing|revising|tightening|trimming|cutting|shortening|condensing|compressing|expanding|polishing|sharpening|clarifying|simplifying|smoothing|softening|strengthening|deepening|reworking|rephrasing|rewording|recasting|restructuring|reordering|rearranging|splitting|merging|joining|combining|moving|swapping|replacing|changing|altering|modifying|adjusting|updating|amending|mending|fixing|correcting|repairing|cleaning\s+up|tidying(?:\s+up)?|proofreading|copy-?editing|formatting|reformatting|italici[sz]ing|translating|converting|adapting|adding|inserting|putting|writing|drafting|continuing|finishing|creating|saving|removing|deleting|dropping|omitting|taking\s+out|making)\b/i;

const TURN_INTO = /^turn(?:ing)?\s+\S[\s\S]*?\binto\b/i;
const SAY_BETTER = /^say(?:ing)?\s+(?:it|this|that)\s+(?:better|differently|more\s+\w+|less\s+\w+|again)\b/i;
const GIVE_CREATIVE = /^giv(?:e|ing)\s+(?!me\b|us\b)(?:the\s+\w+|[a-z]+)\s+(?:a|an|more|less|better|stronger|sharper|clearer|new)\b/i;

function isWorkClause(rawClause) {
  let clause = rawClause.trim();
  if (!clause) return false;
  if (QUESTION_OR_NEGATION.test(clause)) return false;
  clause = clause.replace(/^if\b[^,]{1,80},\s*/i, '').trim();
  if (!clause || QUESTION_OR_NEGATION.test(clause)) return false;
  const prefixMatch = POLITE_PREFIX.exec(clause);
  const mindGerund = Boolean(prefixMatch && /\bwould\s+(?:you|u)\s+mind\b/i.test(prefixMatch[0]));
  const stripped = prefixMatch ? clause.slice(prefixMatch[0].length).trim() : clause;
  if (!stripped) return false;
  if (READ_ONLY_LEAD.test(stripped)) return false;
  if (CHANGE_VERB.test(stripped)) return true;
  if (mindGerund && CHANGE_GERUND.test(stripped)) return true;
  return TURN_INTO.test(stripped) || SAY_BETTER.test(stripped) || GIVE_CREATIVE.test(stripped);
}

const SUBORDINATE = /\b(?:if|whether|when|while|that|who|whom|whose|which|where|why|how|because)\b/i;

function splitWishes(body) {
  const out = [];
  for (const chunk of body.split(/(?:\s+—\s+|\s+--\s+|,\s+then\s+|\s+and\s+then\s+|,\s+and\s+|,\s+but\s+|\s+but\s+)/i)) {
    const c = chunk.trim();
    if (!c) continue;
    const andAt = /\s+and\s+/i.exec(c);
    if (andAt && !SUBORDINATE.test(c.slice(0, andAt.index))) {
      for (const part of c.split(/\s+and\s+/i)) {
        const p = part.trim();
        if (p) out.push(p);
      }
    } else {
      out.push(c);
    }
  }
  return out;
}

export function asksForWork(raw) {
  let text = String(raw || '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  if (!text) return false;
  text = text.replace(LEADING_TAGS, '').trim();
  if (!text) return false;
  if (IN_ANSWER.test(text) || DECISION_ASK.test(text)) return false;

  // Split into sentences while keeping each sentence's ending punctuation so trailing `?` is respected.
  const sentences = text.match(/[^.!?\n;]+[.!?\n;]*/g) || [];
  for (const rawSentence of sentences) {
    const trimmed = rawSentence.trim();
    if (!trimmed) continue;
    const isQuestionMark = /\?+$/.test(trimmed);
    const body = trimmed.replace(/[.!?;]+$/, '').trim();
    if (!body) continue;
    if (isQuestionMark && !POLITE_REQUEST_START.test(body)) continue;
    if (/^(?:would\s+(?:you|u)\s+(?!mind\b|please\b|pls\b)|will\s+(?:you|u)\s+be\b)/i.test(body)) continue;

    for (const part of splitWishes(body)) {
      if (isWorkClause(part)) return true;
    }
  }
  return false;
}
