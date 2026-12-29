/** JSON helpers for reading output the model wrote by hand. */

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function parseJsonLenient(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return repairJson(text);
  }
}

/** The brackets a text lacks at its end, such as `]}`. None if it ends in a string or closes what it never opened. */
export function missingClosers(text: string): string {
  const open: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') open.push('}');
    else if (c === '[') open.push(']');
    else if ((c === '}' || c === ']') && open.pop() !== c) return '';
  }
  return quoted ? '' : open.reverse().join('');
}

/** One best-effort repair pass: code fences, trailing commas, Python literals, single quotes. */
export function repairJson(text: string): unknown {
  let t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  t = t.replace(/,\s*([}\]])/g, '$1');
  t = t.replace(/\b(True|False|None)\b/g, (m) => ({ True: 'true', False: 'false', None: 'null' })[m] ?? m);
  try {
    return JSON.parse(t);
  } catch {
    // Fall through to quote repair.
  }
  const requoted = t.includes('"')
    ? t.replace(/'((?:[^'\\]|\\.)*)'/g, (_, s: string) => `"${s.replace(/"/g, '\\"')}"`)
    : t.replace(/'/g, '"');
  return JSON.parse(requoted);
}
