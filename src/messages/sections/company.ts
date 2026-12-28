export const company = {
  title: "Our requests",
  intro:
    "Maintenance requests attributed to your company. Resolved requests waiting for your answer come first.",
  none: "No requests for your company yet",
  noneHelp: "Requests appear here when someone reports a problem in your company's spaces.",
  reported: "Reported",
  /** A short relative age ("40 m", "5 h", "3 d"); the full date stays in the title. */
  age: (value: number, unit: "m" | "h" | "d") => `${value} ${unit}`,
  reportedAgo: (age: string) => `Reported ${age} ago`,
  listTitle: "Requests",
  back: "← Our requests",
  publicOnly: "You see the same public status and updates as the reporter.",
  nextStep: "Your answer",
  nothingToDo:
    "Nothing is needed from you right now. You'll be able to confirm the fix here once building management marks it as fixed.",
  details: "Details",
  actionsDone: {
    done: "Saved. Thank you.",
    stale: "This request changed before your answer arrived. Check its current status.",
    invalid: "Please describe the problem in at least a few words.",
  } as Record<string, string>,
} as const;
