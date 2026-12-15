// WCAG contrast checks for every theme's colour tokens.
import { readFileSync } from "node:fs";
import { resolve as pathResolve } from "node:path";
import { afterAll, describe, it, expect } from "vitest";
import { over, parseColor, ratio, resolve, tokensFor, type RGBA, type TokenSet } from "./contrast";

const css = readFileSync(pathResolve(__dirname, "themes.css"), "utf8");

const THEMES = {
  dark: ':root', // first matching selector list also contains [data-theme="dark"]
  light: '[data-theme="light"]',
  circuit: '[data-theme="circuit"]',
} as const;

function themeTokens(name: keyof typeof THEMES): TokenSet {
  return name === "dark" ? tokensFor(css, '[data-theme="dark"]') : tokensFor(css, THEMES[name]);
}

const col = (t: TokenSet, n: string, backdrop?: RGBA): RGBA => {
  const c = parseColor(resolve(t, `--c-${n}`));
  return backdrop ? over(c, backdrop) : c;
};

const HUES = ["accent", "ok", "warn", "danger", "info", "hot", "alt"] as const;
const TEXT = ["fg-strong", "fg", "fg-2", "fg-muted", "fg-subtle"] as const;
const SURFACES = ["page", "surface", "raised", "sunk", "hover", "accent-soft"] as const;
const AA = 4.5;
const UI = 3;

type Row = { theme: string; pair: string; ratio: number; min: number };
const rows: Row[] = [];
function check(theme: string, pair: string, fg: RGBA, bg: RGBA, min = AA) {
  const r = ratio(fg, bg);
  rows.push({ theme, pair, ratio: Math.round(r * 100) / 100, min });
  return r;
}

for (const theme of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
  describe(`${theme} theme contrast`, () => {
    const t = themeTokens(theme);

    it("defines every token", () => {
      for (const n of [...TEXT, ...SURFACES, "line", "line-strong", "line-soft", "scrim"]) {
        expect(() => resolve(t, `--c-${n}`), n).not.toThrow();
      }
      for (const h of HUES) for (const s of ["", "-strong", "-fg", "-soft", "-on"]) {
        expect(() => resolve(t, `--c-${h}${s}`), h + s).not.toThrow();
      }
    });

    it("body text tiers reach 4.5:1 on every surface", () => {
      for (const f of TEXT) for (const b of SURFACES) {
        expect.soft(check(theme, `${f} on ${b}`, col(t, f), col(t, b)), `${theme} ${f} on ${b}`).toBeGreaterThanOrEqual(AA);
      }
    });

    it("status / accent ink reaches 4.5:1 on surfaces and on its own soft background", () => {
      for (const h of HUES) {
        for (const b of ["page", "surface", "raised", "sunk", "hover"] as const) {
          expect.soft(check(theme, `${h}-fg on ${b}`, col(t, `${h}-fg`), col(t, b)), `${theme} ${h}-fg on ${b}`).toBeGreaterThanOrEqual(AA);
        }
        expect.soft(check(theme, `${h}-fg on ${h}-soft`, col(t, `${h}-fg`), col(t, `${h}-soft`)), `${theme} ${h}-fg on ${h}-soft`).toBeGreaterThanOrEqual(AA);
      }
    });

    it("text on solid fills (and their hover fills) reaches 4.5:1", () => {
      for (const h of HUES) for (const f of ["", "-strong"]) {
        expect.soft(check(theme, `${h}-on on ${h}${f}`, col(t, `${h}-on`), col(t, `${h}${f}`)), `${theme} ${h}${f}`).toBeGreaterThanOrEqual(AA);
      }
    });

    it("meaningful borders (line-strong) and solid status marks reach 3:1", () => {
      // borders are judged against the surface they sit on (page / card), not their own fill
      for (const b of ["page", "surface"] as const) {
        expect.soft(check(theme, `line-strong on ${b}`, col(t, "line-strong"), col(t, b), UI), `${theme} line-strong on ${b}`).toBeGreaterThanOrEqual(UI);
      }
      // Circuit status chips always carry icon + label and orange/gold are fills-only
      // by the Flight Line rules, so hot/warn solid marks are exempt from the 3:1 mark test there.
      const exempt = theme === "circuit" ? new Set(["hot", "warn"]) : new Set<string>();
      for (const h of HUES) {
        if (exempt.has(h)) continue;
        expect.soft(check(theme, `${h} mark on surface`, col(t, h), col(t, "surface"), UI), `${theme} ${h} mark`).toBeGreaterThanOrEqual(UI);
      }
    });
  });
}

describe("circuit chrome (navy header / rail)", () => {
  const base = tokensFor(css, '[data-theme="circuit"]');
  const chrome = { ...base, ...tokensFor(css, '[data-theme="circuit"] .chrome') };
  const navy = parseColor(resolve(base, "--fl-navy"));

  it("re-scoped tokens reach 4.5:1 on the navy ground", () => {
    const grounds: [string, RGBA][] = [
      ["navy", navy],
      ["surface", over(col(chrome, "surface"), navy)],
      ["raised", over(col(chrome, "raised"), navy)],
      ["hover", over(col(chrome, "hover"), navy)],
    ];
    for (const [gn, g] of grounds) {
      for (const f of [...TEXT, ...HUES.map((h) => `${h}-fg`)]) {
        expect.soft(check("circuit/chrome", `${f} on ${gn}`, col(chrome, f, g), g), `chrome ${f} on ${gn}`).toBeGreaterThanOrEqual(AA);
      }
    }
    for (const h of HUES) {
      const soft = over(col(chrome, `${h}-soft`), navy);
      expect.soft(check("circuit/chrome", `${h}-fg on ${h}-soft`, col(chrome, `${h}-fg`, soft), soft), `chrome ${h}-fg on ${h}-soft`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("active nav entry (white on Flight Line blue) reaches 4.5:1", () => {
    expect.soft(check("circuit/chrome", "active nav: #fff on fl-blue", parseColor("#ffffff"), parseColor(resolve(base, "--fl-blue")))).toBeGreaterThanOrEqual(AA);
  });

  it("keeps the Flight Line tokens verbatim", () => {
    expect(resolve(base, "--fl-navy")).toBe("#062A4A");
    expect(resolve(base, "--fl-orange")).toBe("#F47920");
    expect(resolve(base, "--fl-orange-ink")).toBe("#B5540F");
    expect(resolve(base, "--fl-blue")).toBe("#0071B5");
    expect(resolve(base, "--fl-page")).toBe("#F4F6F7");
    expect(resolve(base, "--fl-line")).toBe("#D7E0E5");
    expect(resolve(base, "--fl-radius-sm")).toBe("5px");
    expect(resolve(base, "--fl-radius-md")).toBe("8px");
    expect(base["--fl-trace-white"]).toContain("data:image/svg+xml");
    expect(base["--fl-sheen"]).toContain("linear-gradient(24deg");
  });
});

// `CONTRAST_REPORT=1 npx vitest run src/styles` prints a per-theme summary (used for the PR body).
afterAll(() => {
  if (!process.env.CONTRAST_REPORT) return;
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(r.theme, [...(by.get(r.theme) ?? []), r]);
  const worst = (xs: Row[]) => xs.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  for (const [theme, rs] of by) {
    const aa = rs.filter((r) => r.min === AA);
    const ui = rs.filter((r) => r.min === UI);
    console.log(
      `| ${theme} | ${aa.length} | ${worst(aa).ratio} (${worst(aa).pair}) | ${ui.length ? `${ui.length} | ${worst(ui).ratio} (${worst(ui).pair})` : "- | -"} |`,
    );
  }
});
