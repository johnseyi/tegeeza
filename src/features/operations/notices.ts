import { m } from "@/messages/en";

/** Page-level success notices after a ticket operation (`?notice=<key>`, fixed catalogue). */
export const NOTICES = {
  acknowledged: m.ticket.acknowledged,
  assigned: m.ticket.assignedOk,
  started: m.ticket.startedOk,
  resolved: m.ticket.resolvedOk,
  cancelled: m.ticket.cancelledOk,
  priority: m.ticket.priorityOk,
  note: m.ticket.noteOk,
  proposed: m.ticket.proposedOk,
  published: m.ticket.publishedOk,
  retracted: m.ticket.retractedOk,
  closed: m.ticket.closedOk,
  rejected: m.ticket.rejectedOk,
  reopened: m.ticket.reopenedOk,
  declined: m.ticket.declinedOk,
  revoked: m.ticket.revokedOk,
  coordinated: m.ticket.coordinatedOk,
} as const;

export type Notice = keyof typeof NOTICES;

/** Only known keys produce text; anything else in the URL is ignored (no reflected content). */
export function noticeText(value: string | string[] | undefined): string | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key && Object.hasOwn(NOTICES, key) ? NOTICES[key as Notice] : null;
}
