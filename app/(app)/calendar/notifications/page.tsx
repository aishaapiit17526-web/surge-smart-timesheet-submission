import type { Metadata } from "next";
import { NotificationInbox } from "@/components/calendar/Notifications";

export const metadata: Metadata = { title: "Calendar notifications" };

export default function CalendarNotificationsPage() {
  return <NotificationInbox />;
}
