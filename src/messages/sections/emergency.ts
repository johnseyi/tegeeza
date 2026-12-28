export const emergency = {
  title: "Emergency guidance for reporters",
  intro:
    "Shown at the top of this building's reporting page. This service doesn't respond to emergencies, so tell people what to do instead.",
  message: "Message",
  messageHint: "For example: “Fire, injury or flooding: call building security first.”",
  phone: "Emergency phone number",
  phoneHint:
    "Optional. Use only a number your building has approved for public use, never a private staff number.",
  save: "Save guidance",
  saving: "Saving…",
  saved: "Guidance saved.",
  cleared: "Guidance removed. Reporters see the standard notice.",
  lastChanged: "Last changed",
  neutral: "Not configured: reporters see the standard non-emergency notice.",
  call: "Call",
  // Shown to reporters above the building's own guidance (guest pages).
  fromBuilding: "From building management",
} as const;
