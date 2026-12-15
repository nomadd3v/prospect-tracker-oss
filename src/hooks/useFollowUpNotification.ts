// Schedules a local notification summarising overdue and due-today follow-ups.
import { useEffect } from "react";
import { LocalNotifications } from "@capacitor/local-notifications";
import { isNative } from "../lib/platform";

const NOTIFICATION_ID = 1001;

/** Schedule/refresh the local follow-up reminder from the current overdue and due-today counts. */
export function useFollowUpNotification(overdueCount: number, dueTodayCount: number) {
  useEffect(() => {
    if (!isNative) return;

    async function schedule() {
      const perms = await LocalNotifications.requestPermissions();
      if (perms.display !== "granted") return;

      await LocalNotifications.cancel({ notifications: [{ id: NOTIFICATION_ID }] });

      if (overdueCount + dueTodayCount === 0) return;

      // Schedule for 7:30am tomorrow if we've already passed that time today
      const now = new Date();
      const target = new Date(now);
      target.setHours(7, 30, 0, 0);
      if (target <= now) target.setDate(target.getDate() + 1);

      const body =
        overdueCount > 0
          ? `${overdueCount} overdue · ${dueTodayCount} due today`
          : `${dueTodayCount} follow-up${dueTodayCount !== 1 ? "s" : ""} due today`;

      await LocalNotifications.schedule({
        notifications: [
          {
            id: NOTIFICATION_ID,
            title: "Follow-ups waiting",
            body,
            schedule: { at: target, allowWhileIdle: true },
            smallIcon: "ic_stat_notification",
          },
        ],
      });
    }

    schedule().catch(() => {});
  }, [overdueCount, dueTodayCount]);
}
