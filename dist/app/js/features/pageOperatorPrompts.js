// Operator instructions belong in drafts, not in the published document.
// Check only visible prose so code samples containing an OPERATOR label stay intact.
export function pageOperatorPrompts(blocks) {
  const found = [];
  function inspect(value, index) {
    if (typeof value !== 'string') return;
    if (/\bOPERATOR\s*:/i.test(value) || /\bLegal review required before publication\b/i.test(value)) {
      if (!found.includes(index)) found.push(index);
    }
  }
  for (const [index, block] of (blocks || []).entries()) {
    if (!block || block.type === 'code') continue;
    for (const key of ['text', 'caption', 'alt', 'attribution']) inspect(block[key], index + 1);
    for (const key of ['items', 'headers', 'rows']) {
      if (Array.isArray(block[key])) block[key].flat().forEach(value => inspect(value, index + 1));
    }
  }
  return found;
}
