export const lite = {
  optional: "optional",
  call: "Call",
  contactLegend: "Your contact details",
  descriptionHint:
    "Say what's wrong and exactly where, for example: “The kitchen tap drips all the time, even when it's turned off.” Please don't include anyone's private details.",
  photosHint:
    "A photo helps maintenance see the problem. Up to 3 photos, 5 MB each. Location data is removed before they're stored.",
  nameLabel: "Your name",
  emailLabel: "Email",
  phoneLabel: "Phone",
  sendNote:
    "Check your report before sending. You'll get a reference and a private tracking link straight away.",
  send: "Send report",
  errorTitle: "Check your report",
  errorPrefix: "Error:",
  categoryError: "Choose what kind of problem it is.",
  descriptionError: "Describe the problem in at least a few words (up to 2,000 characters).",
  nameError: "Your name can be up to 120 characters.",
  emailError: "Enter an email address like name@example.com, or leave it empty.",
  phoneError: "Enter a phone number using digits, spaces, brackets or dashes, or leave it empty.",
  photosError:
    "One of the photos couldn't be used. Use JPEG, PNG or WebP photos up to 5 MB each (3 at most).",
  rateLimited:
    "Too many reports have been sent from here recently. Please wait a while and try again. Your text is still here.",
  unavailableTitle: "Reporting isn't available right now",
  unavailableBody: "Please try again in a few minutes. Your report has not been sent.",
  tooLarge: "The photos are too large to send together. Remove one, or use smaller photos.",
  receivedTitle: "Report received",
  receivedIntro: "Building management can now see your report.",
  reference: "Your reference",
  followTitle: "Follow your report",
  followHint:
    "Save this link now. Without contact details it's the only way to follow your report. If this page was lost, sending the same report again from the same page returns the same reference.",
  openTracking: "Open tracking page",
  // TRACKING-001: opening a private tracking link (the code travels in the link's # part, which
  // is never sent to the server; a small script or the form below sends it in a POST body).
  openTitle: "Open your report",
  opening: "Opening your report…",
  openIntro:
    "Paste the private tracking link you saved when you sent the report, then press Open my report.",
  codeLabel: "Your tracking link or code",
  codeHint:
    "Paste the whole link, or the part after the # sign that starts with trk_. Building management can't see or resend this link.",
  openSubmit: "Open my report",
  openNoScript:
    "Opening a saved link automatically needs JavaScript, which is switched off in this browser. Paste the link below instead.",
  openFailed:
    "We couldn't reach the server to open your report. Check your connection and try again.",
  retry: "Try again",
  openInvalid:
    "We couldn't open a report with that link or code. Check that you copied all of it, or ask building management for help.",
  openRateLimited:
    "Too many attempts from this connection. Please wait a while, then try again with your saved link.",
  openUnavailable: "Tracking isn't available right now. Please try again in a few minutes.",
  linkRetired:
    "This tracking link format no longer works. If you saved your link or code, paste it below. Otherwise, ask building management for help.",
  copy: "Copy link",
  copied: "Link copied.",
  // Upload recovery (GEN-011 §5). Never claim success before the confirmation page, and never
  // claim "nothing was recorded" when the outcome is unknown.
  sending: "Sending your report…",
  sendingSlow:
    "Still sending. On a slow connection this can take a minute or two. Keep this page open.",
  progressLabel: "Sending progress",
  stop: "Stop sending",
  stopped:
    "Sending stopped. We can't be sure whether your report arrived. Your text and photos are still here: send again from this page. If it did arrive, you'll get the same reference, not a second report.",
  unknownOutcome:
    "We couldn't confirm that your report was received. The connection may have dropped. Your text and photos are still here, so send again. If it was received, you'll get the same reference, not a second report.",
  unknownOutcomeServer:
    "We couldn't confirm that your report was saved. Your text is still here: please try again in a moment. Sending again won't create a second report.",
  resumed:
    "You were sending a report from this page before it reloaded. Sending again won't create a second report.",
  photosAgain: "Photos aren't kept after a problem, so please choose them again.",
  changedAfterSend:
    "An earlier report from this page was already received, with different details. If you already have a reference, you don't need to do anything. To send this text as a separate report, press Send report again.",
} as const;
