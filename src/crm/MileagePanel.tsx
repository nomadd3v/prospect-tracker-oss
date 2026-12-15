// Thin composition of MileageControls (start/stop + live status) and
// MileageHistory (day list, review, export). Split so the field surface can mount
// just Controls while the desk Analytics tab keeps this full composition.

import MileageControls from "./mileage/MileageControls";
import MileageHistory from "./mileage/MileageHistory";

/** Mileage controls plus history. */
export default function MileagePanel() {
  return (
    <div className="space-y-4">
      <MileageControls />
      <MileageHistory />
    </div>
  );
}
