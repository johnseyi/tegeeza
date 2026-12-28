// BRAND-001: approved commercial identity.
export const app = {
  name: "Tegeeza",
  tagline: "Making spaces work better.",
  functionalTagline: "Report. Coordinate. Resolve.",
  origin: "Born in Uganda. Built for better spaces.",
  category: "Connected building operations platform",
  // Environment label (BRAND-001 completion): shown everywhere except production, and always
  // consistent with the sign marking for the same environment.
  environmentLabel: {
    demonstration: "Demonstration build · synthetic data only",
    test: "Test environment · synthetic data only",
    preview: "Preview deployment · not for live use",
    staging: "Staging environment · synthetic data only",
  },
  skipToContent: "Skip to main content",
} as const;
