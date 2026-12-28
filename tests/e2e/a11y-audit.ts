import type { Page } from "@playwright/test";

/**
 * Automated WCAG 2.2 AA checks for objectively measurable criteria (GEN-006 §4), shared by the
 * regression a11y suite and the ACTIVATION-001 refusal-page checks. Not a certification.
 */
export async function audit(page: Page) {
  return page.evaluate(() => {
    const problems: string[] = [];
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}[${(el.textContent ?? "").trim().slice(0, 30) || (el as HTMLInputElement).name || ""}]`;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
    };

    // --- Structure (1.3.1, 2.4.2, 3.1.1)
    if (document.documentElement.lang !== "en") problems.push("html lang is not en");
    if (!document.title.trim()) problems.push("empty document title");
    if (document.querySelectorAll("main").length !== 1)
      problems.push("expected exactly one <main>");
    if (document.querySelectorAll("h1").length !== 1)
      problems.push(`expected one h1, found ${document.querySelectorAll("h1").length}`);

    // --- Names for controls (4.1.2, 1.3.1, 3.3.2)
    for (const el of document.querySelectorAll(
      "input:not([type=hidden]), select, textarea, button, a[href]",
    )) {
      if (!visible(el)) continue;
      const labelled =
        (el as HTMLInputElement).labels?.length ||
        el.getAttribute("aria-label")?.trim() ||
        el.getAttribute("aria-labelledby") ||
        (["BUTTON", "A"].includes(el.tagName) && (el.textContent ?? "").trim());
      if (!labelled) problems.push(`no accessible name: ${describe(el)}`);
    }

    // --- Target size (2.5.8 minimum 24×24; inline links in sentences are exempt)
    for (const el of document.querySelectorAll(
      "button, input:not([type=hidden]), select, a[href]",
    )) {
      if (!visible(el)) continue;
      if (el.closest(".sr-only") || el.classList.contains("sr-only")) continue; // visually hidden until focused
      const inlineLink =
        el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p");
      if (inlineLink) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 24)
        problems.push(
          `target < 24px: ${describe(el)} ${Math.round(r.width)}×${Math.round(r.height)}`,
        );
    }

    // --- Text contrast (1.4.3): resolve any CSS colour to sRGB through a canvas.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255] as const;
    };
    const lum = ([r, g, b]: readonly number[]) => {
      const c = [r!, g!, b!].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const background = (el: Element | null): readonly number[] => {
      for (let node = el; node; node = node.parentElement) {
        const c = rgba(getComputedStyle(node).backgroundColor);
        if (getComputedStyle(node).backgroundColor !== "rgba(0, 0, 0, 0)" && c[3] > 0.9) return c;
      }
      return rgba(getComputedStyle(document.body).backgroundColor);
    };
    const seen = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (
        !el ||
        !(n.textContent ?? "").trim() ||
        !visible(el) ||
        el.closest("[aria-hidden=true], .sr-only")
      )
        continue;
      const cs = getComputedStyle(el);
      if (el.closest("button:disabled")) continue;
      const fg = rgba(cs.color);
      const bg = background(el);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      const key = `${cs.color}|${bg.join(",")}`;
      if (ratio < need && !seen.has(key)) {
        seen.add(key);
        problems.push(
          `contrast ${ratio.toFixed(2)} < ${need}: "${(n.textContent ?? "").trim().slice(0, 30)}"`,
        );
      }
    }
    return problems;
  });
}
