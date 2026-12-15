import { describe, expect, it } from "vitest";
import { isDevLoginEnabled } from "@/lib/dev-login";

describe("isDevLoginEnabled", () => {
  it("is on only in development with ENABLE_DEV_LOGIN=true", () => {
    expect(
      isDevLoginEnabled({ NODE_ENV: "development", ENABLE_DEV_LOGIN: "true" }),
    ).toBe(true);
  });

  it.each(["production", "test", undefined])(
    "is off when NODE_ENV is %s, even with ENABLE_DEV_LOGIN=true",
    (nodeEnv) => {
      expect(
        isDevLoginEnabled({ NODE_ENV: nodeEnv, ENABLE_DEV_LOGIN: "true" }),
      ).toBe(false);
    },
  );

  it.each(["false", "", "TRUE", "1", "yes", undefined])(
    "is off in development when ENABLE_DEV_LOGIN is %j",
    (flag) => {
      expect(
        isDevLoginEnabled({ NODE_ENV: "development", ENABLE_DEV_LOGIN: flag }),
      ).toBe(false);
    },
  );

  it("is off under the test runner by default", () => {
    // Vitest runs with NODE_ENV=test, so the real environment must say no
    expect(isDevLoginEnabled()).toBe(false);
  });
});
