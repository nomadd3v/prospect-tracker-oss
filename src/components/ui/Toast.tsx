// Toast notification provider and hook.
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from "lucide-react";

type ToastType = "success" | "error" | "warning" | "info";

interface Toast {
  id: number;
  type: ToastType;
  message: string;
}

interface ToastContextValue {
  toast: (type: ToastType, message: string) => void;
}

const ToastContext = createContext<ToastContextValue>({ toast: () => {} });

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((type: ToastType, message: string) => {
    const id = ++nextId;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3500);
  }, []);

  const dismiss = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id));

  const icon = (type: ToastType) => {
    const cls = "w-4 h-4";
    if (type === "success") return <CheckCircle2 className={`${cls} text-ok-fg`} />;
    if (type === "error") return <XCircle className={`${cls} text-danger-fg`} />;
    if (type === "warning") return <AlertTriangle className={`${cls} text-warn-fg`} />;
    return <Info className={`${cls} text-accent-fg`} />;
  };

  const border = (type: ToastType) => {
    if (type === "success") return "border-ok/30";
    if (type === "error") return "border-danger/30";
    if (type === "warning") return "border-warn/30";
    return "border-accent/30";
  };

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-center gap-2.5 px-4 py-3 bg-surface border ${border(t.type)} rounded-lg shadow-xl animate-in slide-in-from-right`}
          >
            {icon(t.type)}
            <span className="text-[12px] text-fg flex-1">{t.message}</span>
            <button onClick={() => dismiss(t.id)} className="text-fg-subtle hover:text-fg-muted">
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  return useContext(ToastContext);
}
