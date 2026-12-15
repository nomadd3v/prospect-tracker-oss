// Desk provider cluster: the shared DefaultProviders stack plus the
// desk-only selected planning date (src/store/SelectedDateContext.tsx), so
// Canvass / Route / Map / planners all agree on which day is being planned.
// Field mounts DefaultProviders directly and stays today-only.

import type { ReactNode } from "react";
import { DefaultProviders } from "../shared/appProviders";
import { SelectedDateProvider } from "../../store/SelectedDateContext";

export function DeskProviders({ children }: { children: ReactNode }) {
  return (
    <SelectedDateProvider>
      <DefaultProviders>{children}</DefaultProviders>
    </SelectedDateProvider>
  );
}
