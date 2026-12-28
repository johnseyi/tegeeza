export const reporting = {
  title: "Reporting code (QR)",
  intro: "Occupants scan this code to report problems here without an account.",
  none: "This space has no reporting code yet.",
  activeSince: "Active since",
  notReportable: "Reporting is switched off for this space (see Space details).",
  guestDisabled:
    "Guest reporting is currently switched off for this installation. Codes will work once it is switched on.",
  publicLabel: "Location label on the sign",
  publicLabelHint:
    "Shown to people who scan the code. Leave empty to use the floor and space name. Don't include tenant names.",
  create: "Create reporting code",
  creating: "Creating…",
  replace: "Replace code and print a new sign",
  replaceWarning:
    "Replacing creates a new code. Every printed copy of the current sign stops working immediately. To print another copy of the same sign, use Reprint instead.",
  reprint: "Reprint this sign",
  reprinting: "Preparing…",
  reprintHint: "Prints the same code again. Signs already on display keep working.",
  legacyCode:
    "This sign was created before reprinting was available, so its code can't be shown again. To get a printable sign, replace the code. The current printed sign will then stop working.",
  notReprintable: "This code can't be reprinted. Replace it to print a new sign.",
  reprintTitle: "Sign ready to reprint",
  reprintNote: "Same code as the signs already on display, so they keep working.",
  replaceConfirm: "I understand the current printed sign will stop working",
  revoke: "Switch off reporting code",
  revokeConfirm: "I understand people can no longer report here by scanning the current sign",
  revoked: "Reporting code switched off.",
  confirmRequired: "Tick the box to confirm.",
  issuedTitle: "New sign ready. Print or download it now.",
  issuedWarning:
    "You can reprint the same sign later from this page; anyone who sees the sign can use it, so don't share it beyond where it's posted.",
  print: "Print sign",
  download: "Download sign (SVG)",
  signHeading: "Report a maintenance problem",
  signScan: "Scan with your phone camera to report a problem at this location.",
  signNoAccount: "No app or account needed. You can report anonymously.",
  signOrOpen: "Or open this address:",
  signEmergency:
    "Not for emergencies. In an emergency, follow your building's emergency procedures.",
  // Beside the wordmark artwork on the sign (the artwork carries the name).
  signTagline: "Report. Coordinate. Resolve.",
  // READINESS-001 WP4: every sign printed outside production says so, on screen and in the file.
  signMarking: {
    demonstration: "DEMONSTRATION SIGN · NOT FOR LIVE USE",
    test: "TEST SIGN · NOT FOR LIVE USE",
    preview: "PREVIEW SIGN · NOT FOR LIVE USE",
    staging: "STAGING SIGN · NOT FOR LIVE USE",
  },
} as const;
