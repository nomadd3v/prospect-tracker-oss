// Action dispatcher hook — translates ProposedAction objects from the AI
// into ProspectStore reducer dispatches, with toast feedback.

import { useCallback } from "react";
import { useProspects } from "../store/ProspectStore";
import { useToast } from "../components/ui/Toast";
import type { ProposedAction } from "../lib/askApi";

/** Hook that applies AI-proposed actions (status changes, notes, follow-ups) to the store. */
export function useActionDispatcher() {
  const { dispatch } = useProspects();
  const { toast } = useToast();

  return useCallback((action: ProposedAction): void => {
    switch (action.type) {
      case "SET_CANVASS_ROUTE": {
        const { recordIds, date } = action.payload;
        dispatch({ type: "DB_TO_CANVASS", ids: [...recordIds], date });
        toast(
          "success",
          `Added ${recordIds.length} stop${recordIds.length === 1 ? "" : "s"} to ${date}`,
        );
        break;
      }
      default: {
        // Exhaustiveness guard — TS will complain if a future action type isn't handled
        const _exhaustive: never = action.type;
        void _exhaustive;
      }
    }
  }, [dispatch, toast]);
}
