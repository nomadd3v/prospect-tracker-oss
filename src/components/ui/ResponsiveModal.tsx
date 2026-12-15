// Modal that renders as a bottom sheet on phones and a centred dialog on larger screens.
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";

interface ResponsiveModalProps {
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Tailwind max-width class for desktop, e.g. "max-w-lg" or "max-w-2xl" */
  maxWidth?: string;
}

export function ResponsiveModal({
  onClose,
  title,
  children,
  maxWidth = "max-w-lg",
}: ResponsiveModalProps) {
  const isMobile = useIsMobile();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className={
          isMobile
            ? "bg-surface w-full h-full flex flex-col overflow-hidden"
            : `bg-surface border border-line rounded-xl w-full ${maxWidth} max-h-[90vh] overflow-y-auto shadow-2xl`
        }
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-line sticky top-0 bg-surface z-10 shrink-0"
          style={isMobile ? { paddingTop: "calc(var(--sat) + 1rem)" } : undefined}
        >
          <h2 className="text-[15px] font-semibold text-fg-strong">{title}</h2>
          <button
            onClick={onClose}
            className="text-fg-subtle hover:text-fg-2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div
          className={isMobile ? "flex-1 overflow-y-auto" : ""}
          style={isMobile ? { paddingBottom: "var(--sab)" } : undefined}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
