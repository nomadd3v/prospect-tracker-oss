// "Blocklist" settings section. Presentational only: blocklist array + dispatch stay in
// SettingsTab.

import { Ban, Plus, X, RotateCcw } from "lucide-react";
import { Section } from "./shared";
import { DEFAULT_BLOCKLIST } from "./helpers";
import type { useProspects } from "../../store/ProspectStore";
import type { useToast } from "../../components/ui/Toast";

/** Manage names excluded from queues. */
export default function BlocklistSection({
  blocklist,
  blockTerm,
  setBlockTerm,
  dispatch,
  toast,
}: {
  blocklist: string[];
  blockTerm: string;
  setBlockTerm: (v: string) => void;
  dispatch: ReturnType<typeof useProspects>["dispatch"];
  toast: ReturnType<typeof useToast>["toast"];
}) {
  return (
    <Section title="Blocklist" icon={Ban}>
      <div className="space-y-4">
        <p className="text-xs text-fg-subtle">
          Blocked names are filtered out when importing database records. Currently blocking {blocklist.length} terms.
        </p>

        {/* Add term */}
        <div className="flex gap-2">
          <input
            value={blockTerm}
            onChange={(e) => setBlockTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && blockTerm.trim()) {
                dispatch({ type: "ADD_TO_BLOCKLIST", names: [blockTerm.trim()] });
                setBlockTerm("");
                toast("success", `Added "${blockTerm.trim()}" to blocklist`);
              }
            }}
            placeholder="Add business name..."
            className="flex-1 px-3 py-1.5 text-sm bg-page border border-line rounded text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
          <button
            onClick={() => {
              if (!blockTerm.trim()) return;
              dispatch({ type: "ADD_TO_BLOCKLIST", names: [blockTerm.trim()] });
              toast("success", `Added "${blockTerm.trim()}" to blocklist`);
              setBlockTerm("");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-accent-soft hover:bg-accent/30 text-accent-fg border border-accent/30 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </div>

        {/* Current blocklist tags */}
        {blocklist.length > 0 ? (
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
            {blocklist.map((name) => (
              <span
                key={name}
                className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full text-xs bg-page border border-line text-fg-2"
              >
                {name}
                <button
                  onClick={() => {
                    dispatch({ type: "REMOVE_FROM_BLOCKLIST", name });
                    toast("info", `Removed "${name}" from blocklist`);
                  }}
                  className="p-0.5 rounded-full hover:bg-danger/20 hover:text-danger-fg text-fg-subtle transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-fg-subtle italic">Blocklist is empty</p>
        )}

        {/* Default blocklist button */}
        <button
          onClick={() => {
            dispatch({ type: "ADD_TO_BLOCKLIST", names: DEFAULT_BLOCKLIST });
            toast("success", `Added ${DEFAULT_BLOCKLIST.length} default chains to blocklist`);
          }}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-line hover:bg-accent-soft text-fg-muted hover:text-fg transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Load Default Blocklist
        </button>
      </div>
    </Section>
  );
}
