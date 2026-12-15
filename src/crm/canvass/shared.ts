// Shared non-component constants for the CanvassTab section components.
// Split into its own .ts file (rather
// than folded into a .tsx) per react-refresh/only-export-components, mirroring
// src/crm/settings/helpers.tsx.

import { localTodayStr } from "../../lib/date";

export const TODAY = localTodayStr();
export const NOW_MS = new Date(TODAY).getTime(); // module-level; safe to use in render
