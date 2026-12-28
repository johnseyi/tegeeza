export const errorPage = {
  title: "Something went wrong",
  body: "Try again. If it keeps happening, contact support",
  reference: (digest: string) => ` and quote reference ${digest}`,
  retry: "Try again",
} as const;
