import { describe, expect, it } from "vitest";
import { timeZoneProblem } from "../server/utils/env";

describe("timeZoneProblem", () => {
  it("accepts an unset or empty TZ, which means UTC", () => {
    for (const zone of [undefined, "", "   "]) expect(timeZoneProblem(zone)).toBeNull();
  });

  it("accepts real time zone names", () => {
    for (const zone of ["UTC", "Europe/Madrid", "America/Argentina/Buenos_Aires", "Asia/Kolkata", " Europe/Madrid "]) {
      expect(timeZoneProblem(zone), zone).toBeNull();
    }
  });

  it("rejects what Node would quietly read as UTC, and says which value", () => {
    for (const zone of ["Nope/Zone", "Madrid", "Europe/Madriid", "CET-1CEST", "UTC+1x"]) {
      expect(timeZoneProblem(zone), zone).toBe(`TZ "${zone}" is not a time zone name`);
    }
  });
});
