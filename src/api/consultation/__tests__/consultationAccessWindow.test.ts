import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachConsultationAccessWindow,
  buildStoredConsultationAccessWindowFields,
  extractConsultationDepartmentId,
} from "../consultationAccessWindow";

describe("consultationAccessWindow", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("extracts department ids from populated consultation records", () => {
    expect(extractConsultationDepartmentId({
      patientCaseId: {
        patient: {
          departments: [{ _id: { toString: () => "dept-1" } }],
        },
      },
    })).toBe("dept-1");

    expect(extractConsultationDepartmentId(null)).toBeUndefined();
  });

  it("builds normalized stored access window fields", () => {
    const result = buildStoredConsultationAccessWindowFields(
      "2026-09-26T10:30:00.000Z",
      { consultationAccessDaysBefore: 3, consultationAccessDaysAfter: 30 },
    );

    expect(result).toEqual(expect.objectContaining({
      consultationAccessDaysBefore: 3,
      consultationAccessDaysAfter: 30,
    }));
    expect(new Date(result!.consultationAccessActiveFrom).getTime()).toBeLessThan(
      new Date("2026-09-26T10:30:00.000Z").getTime(),
    );
    expect(new Date(result!.consultationAccessActiveUntil).getTime()).toBeGreaterThan(
      new Date("2026-09-26T10:30:00.000Z").getTime(),
    );
  });

  it("returns null for invalid consultation dates", () => {
    expect(buildStoredConsultationAccessWindowFields("not-a-date", {
      consultationAccessDaysBefore: 3,
      consultationAccessDaysAfter: 30,
    })).toBeNull();
  });

  it("uses stored window fields and reports whether the window is active", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-26T12:00:00.000Z"));

    const result = await attachConsultationAccessWindow({
      _id: "consult-1",
      consultationAccessActiveFrom: "2026-09-25T00:00:00.000Z",
      consultationAccessActiveUntil: "2026-09-27T23:59:59.999Z",
      consultationAccessDaysBefore: 2,
      consultationAccessDaysAfter: 7,
    });

    expect(result.consultationAccessWindow).toEqual({
      consultationAccessDaysBefore: 2,
      consultationAccessDaysAfter: 7,
      activeFrom: "2026-09-25T00:00:00.000Z",
      activeUntil: "2026-09-27T23:59:59.999Z",
      isActive: true,
    });
  });
});
