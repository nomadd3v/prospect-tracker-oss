// Selected planning date — shared by Canvass / Route / Map / planners so they
// all agree on which day is being viewed or planned.
//
// Only the DESK surface mounts SelectedDateProvider (src/surfaces/desk/index.tsx).
// Field never does: useSelectedDate() then falls through to "today" with a
// no-op setter, so every field consumer keeps its pre-existing today-only
// behaviour (the date-selector UI keys off `isProvided`).

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { localTodayStr } from "../lib/date";

export interface SelectedDateValue {
  /** YYYY-MM-DD (local calendar) */
  date: string;
  setDate: (next: string) => void;
  /** true only inside a SelectedDateProvider (i.e. the desk surface) */
  isProvided: boolean;
}

const SelectedDateContext = createContext<SelectedDateValue | null>(null);

export function SelectedDateProvider({ children, initialDate }: { children: ReactNode; initialDate?: string }) {
  const [date, setDate] = useState<string>(() => initialDate || localTodayStr());
  const value = useMemo<SelectedDateValue>(() => ({ date, setDate, isProvided: true }), [date]);
  return <SelectedDateContext.Provider value={value}>{children}</SelectedDateContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSelectedDate(): SelectedDateValue {
  const ctx = useContext(SelectedDateContext);
  if (ctx) return ctx;
  return { date: localTodayStr(), setDate: () => {}, isProvided: false };
}
