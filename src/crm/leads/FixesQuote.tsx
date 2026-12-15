// BuildBridge walk-in pipeline: the 3 fixes handed over on the card, and the quote.
import { useState } from "react";
import type { ProspectLead } from "../../types/prospect";

interface Props {
  lead: ProspectLead;
  inputClass: string;
  sectionTitle: string;
  onSave: (updates: Partial<ProspectLead>) => void;
}

/** Editor for the "fixes handed over" list and the quote amount on a lead. */
export function FixesQuote({ lead, inputClass, sectionTitle, onSave }: Props) {
  const [fixes, setFixes] = useState<string[]>(() => {
    const f = [...(lead.fixes ?? [])];
    while (f.length < 3) f.push("");
    return f.slice(0, 3);
  });
  const [quote, setQuote] = useState(lead.quoteAmount != null ? String(lead.quoteAmount) : "");

  const saveFixes = () => {
    const clean = fixes.map((f) => f.trim()).filter(Boolean);
    const prev = (lead.fixes ?? []).join("\n");
    if (clean.join("\n") !== prev) onSave({ fixes: clean });
  };
  const saveQuote = () => {
    const n = quote.trim() === "" ? null : Number(quote.replace(/[$,]/g, ""));
    if (n !== null && !Number.isFinite(n)) return;
    if (n !== (lead.quoteAmount ?? null)) onSave({ quoteAmount: n });
  };

  return (
    <section data-testid="lead-fixes-quote">
      <h3 className={sectionTitle}>3 fixes handed over</h3>
      <div className="space-y-1.5">
        {fixes.map((f, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="text-xs text-fg-subtle w-3">{i + 1}.</span>
            <input
              className={inputClass}
              data-testid={`fix-${i + 1}`}
              value={f}
              placeholder={i === 0 ? "e.g. site doesn't load on phones" : ""}
              onChange={(e) => setFixes((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}
              onBlur={saveFixes}
            />
          </div>
        ))}
      </div>
      <h3 className={`${sectionTitle} mt-4`}>Quote</h3>
      <div className="flex items-center gap-2">
        <span className="text-sm text-fg-muted">$</span>
        <input
          className={inputClass}
          data-testid="quote-amount"
          inputMode="decimal"
          value={quote}
          placeholder="not quoted yet"
          onChange={(e) => setQuote(e.target.value)}
          onBlur={saveQuote}
        />
      </div>
    </section>
  );
}
