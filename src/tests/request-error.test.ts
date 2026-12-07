import { describe, expect, it } from "vitest";
import { commonErrorKey, errorStatus } from "../app/utils/request-error";

describe("errorStatus", () => {
  it("reads the status from either shape", () => {
    expect(errorStatus({ statusCode: 404 })).toBe(404);
    expect(errorStatus({ status: 403 })).toBe(403);
    expect(errorStatus({ response: { status: 500 } })).toBe(500);
  });

  it("is undefined when there is none", () => {
    for (const error of [null, undefined, "boom", new Error("x"), {}]) {
      expect(errorStatus(error)).toBeUndefined();
    }
  });
});

describe("commonErrorKey", () => {
  it("names what the common statuses mean", () => {
    expect(commonErrorKey({ statusCode: 401 })).toBe("errors.signedOut");
    expect(commonErrorKey({ statusCode: 403 })).toBe("errors.forbidden");
    expect(commonErrorKey({ statusCode: 404 })).toBe("errors.notFound");
    expect(commonErrorKey({ statusCode: 429 })).toBe("errors.tooManyRequests");
    expect(commonErrorKey({ statusCode: 500 })).toBe("errors.server");
    expect(commonErrorKey({ statusCode: 503 })).toBe("errors.server");
  });

  it("leaves everything else to the caller", () => {
    for (const status of [400, 409, 413, 422]) expect(commonErrorKey({ statusCode: status })).toBeNull();
  });

  it("recognises a request that got no answer, but not any other error", () => {
    expect(commonErrorKey({ name: "FetchError" })).toBe("errors.offline");
    expect(commonErrorKey(new Error("x"))).toBeNull();
    expect(commonErrorKey(null)).toBeNull();
  });
});
