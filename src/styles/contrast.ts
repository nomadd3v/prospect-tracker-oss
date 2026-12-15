// Tiny WCAG helpers + a parser for the --c-* theme tokens in themes.css.
// Used by themes.contrast.test.ts; kept separate so a report script can reuse it.

export type RGBA = [number, number, number, number];

export function parseColor(raw: string): RGBA {
  const v = raw.trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3})$/);
  if (m) return [...m[1].split("").map((c) => parseInt(c + c, 16)), 1] as RGBA;
  m = v.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)).concat(1) as RGBA;
  m = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  throw new Error(`unparseable colour: ${raw}`);
}

/** Composite fg over an (opaque) backdrop. */
export function over(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3];
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1) as RGBA;
}

function lin(c: number) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function luminance([r, g, b]: RGBA) {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function ratio(a: RGBA, b: RGBA) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Split CSS into [selector, declarations] rules (flat; themes.css has no nesting). */
export function parseRules(css: string) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: { selector: string; decls: Record<string, string> }[] = [];
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls: Record<string, string> = {};
    // declarations are `;`-separated; the url("data:...") value contains no bare `;`
    for (const d of m[2].split(/;(?![^(]*\))/)) {
      const i = d.indexOf(":");
      if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    rules.push({ selector: m[1].replace(/\s+/g, " ").trim(), decls });
  }
  return rules;
}

export type TokenSet = Record<string, string>;

/** Merge the rules whose selector list contains `sel`, in source order. */
export function tokensFor(css: string, sel: string, scopeExtra?: TokenSet): TokenSet {
  const out: TokenSet = { ...(scopeExtra ?? {}) };
  for (const r of parseRules(css)) {
    const sels = r.selector.split(",").map((s) => s.trim());
    if (sels.includes(sel)) Object.assign(out, r.decls);
  }
  return out;
}

export function resolve(tokens: TokenSet, name: string, depth = 0): string {
  if (depth > 10) throw new Error(`var cycle at ${name}`);
  const raw = tokens[name];
  if (raw === undefined) throw new Error(`missing token ${name}`);
  const m = raw.match(/^var\(\s*(--[\w-]+)\s*\)$/);
  return m ? resolve(tokens, m[1], depth + 1) : raw;
}
