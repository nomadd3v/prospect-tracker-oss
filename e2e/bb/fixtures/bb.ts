// Fixtures for the BuildBridge tracker e2e (mocked Supabase, no real data touched).
export const PROJECT_REF = "your-project-ref";
export const OWNER_UID = "11111111-2222-4333-8444-555555555555";
export const REP = { id: "00000000-0000-4000-a000-000000000001", name: "Alex", initials: "AL", auth_user_id: OWNER_UID, role: "owner" };
export const USER = { id: OWNER_UID, aud: "authenticated", role: "authenticated", email: "owner@example.test", app_metadata: { provider: "email" }, user_metadata: {}, created_at: "2026-11-27T00:00:00Z" };
export const LEAD = {
  id: "bb-test-plumbing", name: "Test Plumbing Co", contact: "", phone: "(555) 555-0100", email: "", address: "", city: "Fairview", state: "IL", zip: "",
  type: "trades", stations: 0, handhelds: null, kds_screens: null, value: 0, monthly_recurring: 0, source: "research 2026-11-26", priority: "hot", stage: "visited",
  notes: "Site problems: no https", current_pos: "", website: "", menu_link: "", owner: "Alex", follow_up_date: "", last_contact: "", lost_reason: "", referred_by: "",
  tags: ["trades"], activities: [], follow_ups: [], created_at: "2026-11-27T00:00:00Z", updated_at: "2026-11-27T00:00:00Z",
  fixes: [], quote_amount: null,
};
export const BB_STAGE_LABELS = ["New", "Visited", "Fixes Given", "Interested", "Quoted", "Won"];

const today = new Date(); const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
export const STOP = {
  id: "stop-test-salon", name: "Test Salon Walk-in", address: "1 Main St", city: "Fairview", state: "IL", zip: "12348", phone: "(555) 555-0101", email: "", website: "",
  status: "not_visited", date: ymd, priority: 1, notes: "Walk-in visit", notes_log: [], history: [], follow_up_date: "", from_db_id: null, converted_lead_id: null,
  created_at: "2026-11-27T00:00:00Z", updated_at: "2026-11-27T00:00:00Z", lat: null, lng: null, rep_id: "00000000-0000-4000-a000-000000000001",
  is_square_opportunity: false, decision_maker: null, place_id: null, terminals: null, handhelds: null, kds_screens: null, entity_split: null, fixes: [],
};
