import { describe, expect, it, vi } from "vitest";

vi.mock("svg-captcha", () => ({
  default: {
    create: vi.fn(() => ({
      text: "ABCD12",
      data: "<svg>captcha</svg>",
    })),
  },
}));

import { captchaService } from "../captchaService";

describe("captchaService", () => {
  it("generates captcha data and verifies matching input case-insensitively", () => {
    const captcha = captchaService.generate();

    expect(captcha.id).toBeTruthy();
    expect(captcha.svg).toBe("<svg>captcha</svg>");
    expect(captchaService.verify(captcha.id, "abcd12")).toBe(true);
  });

  it("rejects incorrect input", () => {
    const captcha = captchaService.generate();

    expect(captchaService.verify(captcha.id, "wrong")).toBe(false);
  });

  it("returns false for malformed encrypted input", () => {
    expect(captchaService.verify("%%%not-base64%%%", "anything")).toBe(false);
  });
});
