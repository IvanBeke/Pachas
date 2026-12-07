import { MAX_AMOUNT } from "../../shared/money";

function separators(locale: string | undefined): { decimal: string; group: string } {
  const parts = new Intl.NumberFormat(locale).formatToParts(1_000_000.5);
  const decimal = parts.find((part) => part.type === "decimal")?.value ?? ".";
  const group = parts.find((part) => part.type === "group")?.value ?? (decimal === "." ? "," : ".");
  return { decimal, group };
}

/**
 * Text as an amount (typed or pasted), or null when it isn't a positive number. Spaces,
 * currency symbols and a currency code are ignored. A point or comma is the
 * decimal separator of the app's locale; the other one groups thousands, unless
 * it can only be a decimal (it is not followed by exactly three digits), so a
 * sheet from another locale still reads correctly.
 */
export function parseAmount(text: string, locale: string | undefined): number | null {
  const stripped = text
    .replace(/[\s\u00a0\u202f]/g, "")
    .replace(/\p{Sc}/gu, "")
    .replace(/^[A-Z]{3}(?=[\d.,])|(?<=[\d.,])[A-Z]{3}$/, "");
  if (!/^\d[\d.,]*$/.test(stripped)) return null;
  const { group } = separators(locale);
  const used = [...new Set(stripped.match(/[.,]/g) ?? [])];
  let normalised: string;
  if (used.length === 2) {
    // Both appear: the last one is the decimal separator.
    const decimalChar = stripped.lastIndexOf(".") > stripped.lastIndexOf(",") ? "." : ",";
    const groupChar = decimalChar === "." ? "," : ".";
    if (stripped.split(decimalChar).length > 2) return null;
    normalised = stripped.split(groupChar).join("").replace(decimalChar, ".");
  } else if (used.length === 1) {
    const mark = used[0]!;
    const pieces = stripped.split(mark);
    const afterLast = pieces[pieces.length - 1]!;
    const isGroup =
      pieces.length > 2 || (mark === group && afterLast.length === 3 && pieces[0] !== "0");
    if (isGroup) {
      if (!pieces.slice(1).every((piece) => piece.length === 3)) return null;
      normalised = pieces.join("");
    } else {
      normalised = pieces.join(".");
    }
  } else {
    normalised = stripped;
  }
  const value = Number(normalised);
  return Number.isFinite(value) && value > 0 && value <= MAX_AMOUNT ? value : null;
}
