/**
 * useFeature(key) / useFeatures(): gate an "extra" behind the rep-feature
 * registry (src/lib/features.ts). Owner sees everything unless previewing the
 * rep view; anyone else (rep, admin, unknown role) sees only the keys in
 * app_config.rep_features.
 */

import { useRole } from "./useRole";
import { useRepPreview } from "./useUiMode";
import { useRepFeatures } from "./repFeaturesStore";
import { isFeatureEnabled, type FeatureKey } from "../lib/features";

export function useFeatures(): (key: FeatureKey) => boolean {
  const { isOwner } = useRole();
  const preview = useRepPreview();
  const repFeatures = useRepFeatures();
  return (key) => isFeatureEnabled({ key, isOwner, preview, repFeatures });
}

export function useFeature(key: FeatureKey): boolean {
  return useFeatures()(key);
}
