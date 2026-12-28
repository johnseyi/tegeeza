/**
 * Notification templates (GEN-009 §11–§12). Plain text only. Occupant messages (reporter,
 * tenant representative) carry public information only: reference, location label, category,
 * status and the text of a PUBLISHED update. Never internal notes, reasons, staff names,
 * contact details or tracking links (the raw tracking token is never stored, so it can't be).
 * Relative imports only: also used by the local worker script outside Next.js.
 */
export type NotificationContext = {
  eventType: string;
  recipientKind: string;
  reference: string;
  buildingName: string;
  locationLabel: string;
  categoryLabel: string;
  publicBody: string | null;
};

export type RenderedEmail = { subject: string; text: string };

const OCCUPANT = new Set(["reporter", "tenant_rep"]);

const FOOTER =
  "\n\nThis is an automatic message from Tegeeza, the maintenance reporting service your building uses. " +
  "It isn't monitored and isn't an emergency service.";

export function renderEmail(ctx: NotificationContext): RenderedEmail | null {
  const where = `${ctx.buildingName}, ${ctx.locationLabel}`;
  const ref = ctx.reference;
  const occupant = OCCUPANT.has(ctx.recipientKind);
  switch (ctx.eventType) {
    case "report_submitted":
      return occupant
        ? null
        : {
            subject: `New maintenance report ${ref} (${ctx.categoryLabel})`,
            text: `A new report was submitted for ${where}.\nReference: ${ref}\nProblem type: ${ctx.categoryLabel}\n\nOpen the requests inbox to review it.${FOOTER}`,
          };
    case "assignment_created":
      return occupant
        ? null
        : {
            subject: `Assigned to you: ${ref} (${ctx.categoryLabel})`,
            text: `Request ${ref} at ${where} has been assigned to you.\nProblem type: ${ctx.categoryLabel}\n\nSign in to see the details.${FOOTER}`,
          };
    case "public_update":
      return ctx.publicBody
        ? {
            subject: `Update on your report ${ref}`,
            text: `Building management posted an update on report ${ref} (${ctx.categoryLabel}, ${where}):\n\n${ctx.publicBody}\n\nUse the tracking link you saved to follow the report.${FOOTER}`,
          }
        : null;
    case "resolution_recorded":
      return {
        subject: `Report ${ref} has been marked as fixed`,
        text: `Report ${ref} (${ctx.categoryLabel}, ${where}) has been marked as fixed.\n\nOpen the tracking link you saved to confirm it's fixed, or tell building management it isn't.${FOOTER}`,
      };
    case "resolution_rejected":
      return occupant
        ? null
        : {
            subject: `Not fixed: ${ref} was reopened`,
            text: `The resolution of ${ref} at ${where} wasn't accepted, so the request was reopened.\n\nSign in to see what's still wrong.${FOOTER}`,
          };
    case "reopen_requested":
      return occupant
        ? null
        : {
            subject: `Reopening requested: ${ref}`,
            text: `Someone asked to reopen closed request ${ref} at ${where}.\n\nSign in to review the request.${FOOTER}`,
          };
    case "reopen_approved":
      return {
        subject: `Report ${ref} has been reopened`,
        text: occupant
          ? `Building management reopened report ${ref} (${ctx.categoryLabel}, ${where}).${FOOTER}`
          : `Request ${ref} at ${where} has been reopened and is assigned to you.${FOOTER}`,
      };
    case "reopen_declined":
      return occupant
        ? {
            subject: `Report ${ref} stays closed`,
            text: `Building management reviewed your request to reopen report ${ref} (${where}) and decided to keep it closed. Contact building management if the problem continues.${FOOTER}`,
          }
        : null;
    case "management_closure":
      return occupant
        ? {
            subject: `Report ${ref} has been closed`,
            text: `Building management closed report ${ref} (${ctx.categoryLabel}, ${where}) after checking the repair. If the problem is back, use your tracking link to ask for it to be reopened.${FOOTER}`,
          }
        : null;
    default:
      return null;
  }
}
