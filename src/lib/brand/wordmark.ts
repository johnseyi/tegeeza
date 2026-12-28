/**
 * Approved Tegeeza wordmark (BRAND-001, Tegeeza-Wordmark-Assets v1.0): Inter Bold letterforms,
 * outlined. Path data copied VERBATIM from public/brand/tegeeza-wordmark-forest.svg by script;
 * do not edit by hand. Colour is applied by the caller (forest on paper, white on dark bars).
 * The application symbol (BrandMark) stays the favicon and app icon, as the asset README says.
 */
export const WORDMARK_SOURCE_VIEWBOX = "0 0 337.15 112";
/** The artwork's own box cropped to its ink (no change to the letterforms) for UI sizing. */
export const WORDMARK_VIEWBOX = "12 28 310 76";
export const WORDMARK_GROUP_TRANSFORM = "translate(12 85) scale(0.0400390625 -0.0400390625)";
export const WORDMARK_PATHS: readonly { transform: string; d: string }[] = [
  {
    transform: "translate(0 0)",
    d: "M683 1118H474V1384H174V1118H20V889H174V301C174 96 296 -16 520 -16C580 -16 647 -9 714 11L671 236C649 230 599 223 576 223C503 223 474 256 474 327V889H683Z",
  },
  {
    transform: "translate(715 0)",
    d: "M633 -22C893 -22 1071 99 1126 285L854 336C822 250 743 204 638 204C487 204 385 298 378 481H1143V565C1143 947 910 1132 618 1132C291 1132 81 898 81 553C81 200 291 -22 633 -22ZM380 669C392 807 478 906 621 906C760 906 839 815 854 669Z",
  },
  {
    transform: "translate(1900 0)",
    d: "M625 -442C940 -442 1166 -294 1166 9V1118H871V930H858C817 1019 725 1132 537 1132C289 1132 81 939 81 561C81 191 284 16 536 16C717 16 805 108 846 198H869V-8C869 -155 776 -224 623 -224C477 -224 408 -159 380 -96L122 -168C171 -328 345 -442 625 -442ZM630 244C474 244 389 368 389 563C389 755 472 892 630 892C784 892 870 761 870 563C870 363 783 244 630 244Z",
  },
  {
    transform: "translate(3159 0)",
    d: "M633 -22C893 -22 1071 99 1126 285L854 336C822 250 743 204 638 204C487 204 385 298 378 481H1143V565C1143 947 910 1132 618 1132C291 1132 81 898 81 553C81 200 291 -22 633 -22ZM380 669C392 807 478 906 621 906C760 906 839 815 854 669Z",
  },
  {
    transform: "translate(4344 0)",
    d: "M633 -22C893 -22 1071 99 1126 285L854 336C822 250 743 204 638 204C487 204 385 298 378 481H1143V565C1143 947 910 1132 618 1132C291 1132 81 898 81 553C81 200 291 -22 633 -22ZM380 669C392 807 478 906 621 906C760 906 839 815 854 669Z",
  },
  {
    transform: "translate(5529 0)",
    d: "M120 0H1053V242H514V250L1034 919V1118H137V876H671V868L120 182Z",
  },
  {
    transform: "translate(6667 0)",
    d: "M440 -22C605 -22 713 51 767 155H777V0H1061V753C1061 1024 827 1132 587 1132C337 1132 157 1021 100 827L375 781C399 853 470 910 586 910C698 910 761 856 761 761V756C761 683 682 675 490 656C270 635 68 563 68 313C68 92 227 -22 440 -22ZM525 189C426 189 356 234 356 321C356 411 430 454 541 470C607 479 726 495 763 521V400C763 282 665 189 525 189Z",
  },
];

/** The wordmark as an SVG string (lightweight guest page, downloadable sign). */
export function wordmarkSvg(fill: string, height: number, label = "Tegeeza"): string {
  const [, , w, h] = WORDMARK_VIEWBOX.split(" ").map(Number);
  const width = Math.round(((w ?? 310) / (h ?? 76)) * height * 100) / 100;
  const body = WORDMARK_PATHS.map((p) => `<path transform="${p.transform}" d="${p.d}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${WORDMARK_VIEWBOX}" width="${width}" height="${height}" role="img" aria-label="${label}" focusable="false"><g fill="${fill}" transform="${WORDMARK_GROUP_TRANSFORM}">${body}</g></svg>`;
}
