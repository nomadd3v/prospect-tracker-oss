// Lead drawer: photos + voice memos attached to the lead, plus those on the
// canvass stop(s) it was converted from.
import { useMemo } from "react";
import { useProspects } from "../../store/ProspectStore";
import MediaStrip from "./MediaStrip";

/** Photos and memos for a lead, including those of the stops it was converted from. */
export default function LeadMediaSection({ leadId, className }: { leadId: string; className: string }) {
  const { canvassStops } = useProspects();
  const stopIds = useMemo(
    () => canvassStops.filter((s) => s.convertedLeadId === leadId).map((s) => s.id),
    [canvassStops, leadId],
  );
  return (
    <section>
      <h3 className={className}>Storefront &amp; voice memos</h3>
      <MediaStrip leadIds={[leadId]} stopIds={stopIds} attachTo={{ leadId }} />
    </section>
  );
}
