export const work = {
  title: "My work",
  intro: "Requests assigned to you. Urgent and high priority first.",
  active: "Active assignments",
  history: "Earlier assignments",
  noHistory: "No earlier work yet.",
  showHistory: "Show earlier assignments",
  hideHistory: "Hide earlier assignments",
  none: "Nothing assigned to you right now",
  noneHelp: "Building management will assign requests to you here.",
  notPersonnel:
    "Your account isn't set up as maintenance personnel yet. Ask an administrator to add you to the maintenance team.",
  assigned: "Assigned",
  ended: "Ended",
  /** A short relative age ("40 m", "5 h", "3 d"); the full date stays in the title. */
  age: (value: number, unit: "m" | "h" | "d") => `${value} ${unit}`,
  assignedAgo: (age: string) => `Assigned ${age} ago`,
  assignedJustNow: "Assigned just now",
  endedJustNow: "Ended just now",
  endedAgo: (age: string) => `Ended ${age} ago`,
  nextStep: "Next step",
  nextStart: "Start work when you arrive. The reporter then sees that work is in progress.",
  nextResolve: "When the problem is fixed, record what was done.",
  nextWaiting:
    "You recorded the fix. Building management or the reporter closes the request; nothing more is needed from you.",
  nextFinished: "This request is finished. Nothing more is needed from you.",
  nextNotActive: "You're no longer assigned to this request. You can still read its history.",
  details: "Details",
  photosHelp: "Open a photo to see it full size.",
  communicationHint:
    "Notes stay with staff. Building management checks suggestions before the occupant sees them.",
} as const;
