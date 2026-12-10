import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "..");
const SKIP = new Set(["node_modules", ".nuxt", ".output", ".data", "drizzle"]);
const SELF = join("tests", "no-legacy-date.test.ts");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|vue|mjs)$/.test(name) ? [path] : [];
  });
}

/** Source without comments and string contents, so prose and messages can mention `Date`. */
function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""');
}

const LEGACY = /(?<![\w.])Date\b|\.(toISOString|toLocaleDateString|toLocaleTimeString|getTime|getFullYear|getMonth|getDate|getTimezoneOffset)\(/;

describe("dates", () => {
  it("use Temporal; the legacy Date is not used", () => {
    const offenders = sources(ROOT)
      .filter((file) => relative(ROOT, file) !== SELF)
      .filter((file) => LEGACY.test(code(readFileSync(file, "utf8"))))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });
});
