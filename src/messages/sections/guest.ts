export const guest = {
  // Shown beside the wordmark artwork (which carries the name "Tegeeza").
  shellService: "Maintenance reporting",
  pageTitle: "Report a problem",
  locationIntro: "You're reporting a problem at",
  categoryLegend: "What kind of problem is it?",
  description: "Describe the problem",
  descriptionHint:
    "Say what's wrong and exactly where. Please don't include anyone's private details.",
  photos: "Photos",
  photosHint:
    "Up to 3 photos, 5 MB each. They're checked and cleaned of location data before they're stored.",
  photoRemove: "Remove photo",
  contactLegend: "Contact details",
  contactHint:
    "Add contact details only if you want direct updates. You can follow your report with the tracking link either way.",
  name: "Your name",
  email: "Email",
  phone: "Phone",
  anonymousNote: "You can send this report without giving your name or contact details.",
  review: "Review report",
  reviewTitle: "Check your report",
  reviewNone: "Not provided",
  edit: "Edit report",
  send: "Send report",
  sending: "Sending…",
  emergency:
    "This is not an emergency service. For fire, injury or immediate danger, follow your building's emergency procedures.",
  successTitle: "Report received",
  successBody: "Building management can now see your report.",
  reference: "Your reference",
  trackingTitle: "Follow your report",
  trackingIntro:
    "Save this link now. Without contact details it's the only way to follow your report, and it can't be shown again.",
  openTracking: "Open tracking page",
  copy: "Copy link",
  copied: "Link copied.",
  another: "Report another problem here",
  required: "Choose one of the problem types.",
  descriptionLength: "Write at least 3 characters (up to 2,000).",
  emailInvalid: "Enter a valid email address, or leave it empty.",
  phoneInvalid: "Enter a valid phone number, or leave it empty.",
  tooManyPhotos: "You can add up to 3 photos.",
  photoTooLarge: "Each photo must be 5 MB or smaller.",
  errors: {
    location_unavailable:
      "This reporting code isn't active any more. Please tell building management.",
    rate_limited:
      "Too many reports have been sent from this connection recently. Please wait a few minutes, or tell building management.",
    invalid_category: "Choose one of the listed problem types.",
    invalid_input: "Some details aren't valid. Check the form and try again.",
    changed_after_send:
      "This report was changed after an earlier attempt was sent. Check whether you received a reference; if not, send it again.",
    invalid_photos:
      "One of the photos couldn't be used. Remove it or choose a different photo, then try again.",
    unavailable:
      "We couldn't confirm that your report was received. Your text is still here. Please try again in a moment.",
    network:
      "We couldn't reach the server, so your report may not have been sent. Your text is still here, so you can try again.",
    too_large: "The report is too large to send. Remove a photo and try again.",
    reporting_unavailable:
      "Online reporting is not available right now. Your report has not been sent. Please contact your building management team directly to report a maintenance issue.",
  },
  // ACTIVATION-001: a valid sign for a building that is not open for online reporting.
  reportingClosedTitle: "Online reporting is not available right now.",
  reportingClosedBody:
    "Please contact your building management team directly to report a maintenance issue.",
  reportingClosedTracking:
    "If you have already submitted a report, you can still use your existing tracking link to follow its progress.",
  reportingClosedNotSent: "Your report has not been sent.",
  reportingClosedLocationIntro: "This sign is for",
  unavailableTitle: "This reporting code isn't active",
  unavailableBody:
    "It may have been replaced or switched off. Please tell building management. No information about this location is shown here.",
  serviceTitle: "Reporting is temporarily unavailable",
  serviceBody: "We can't take reports right now. Please try again shortly.",
} as const;
