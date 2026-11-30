import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  findByIdAndUpdate: vi.fn(),
  findById: vi.fn(),
  find: vi.fn(),
}));

vi.mock("../codeAccessLogModel", () => ({
  CodeAccessLogModel: mocks,
}));

vi.mock("@/common/utils/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { codeAccessLogRepository } from "../codeAccessLogRepository";

describe("CodeAccessLogRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates an access log and initializes session state", async () => {
    const document = {
      _id: "log-1",
      code: "CASE-01",
      toObject: () => ({ _id: "log-1", code: "CASE-01", formsCompleted: [] }),
    };
    mocks.create.mockResolvedValue(document);

    const result = await codeAccessLogRepository.createAccessLog({
      codeId: "code-1",
      code: "CASE-01",
      patientCaseId: "case-1",
    });

    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      codeId: "code-1",
      code: "CASE-01",
      patientCaseId: "case-1",
      formsCompleted: [],
      successful: false,
    }));
    expect(result).toEqual(expect.objectContaining({ _id: "log-1", formsCompleted: [] }));
  });

  it("adds form completion to a matching access log", async () => {
    mocks.findByIdAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: "log-1",
        formsCompleted: [{ formId: "form-1" }],
      }),
    });

    const completion = {
      formId: "form-1",
      formTemplateName: "EFAS",
      startedAt: new Date("2026-09-26T08:00:00.000Z"),
      completedAt: new Date("2026-09-26T08:05:00.000Z"),
      durationMs: 300000,
    };

    const result = await codeAccessLogRepository.addFormCompletion("log-1", completion);

    expect(mocks.findByIdAndUpdate).toHaveBeenCalledWith(
      "log-1",
      expect.objectContaining({ $push: { formsCompleted: completion } }),
      { new: true },
    );
    expect(result).toEqual(expect.objectContaining({ _id: "log-1" }));
  });

  it("returns null when a completion log does not exist", async () => {
    mocks.findByIdAndUpdate.mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });

    expect(await codeAccessLogRepository.addFormCompletion("missing", {
      formId: "form-1",
      formTemplateName: "EFAS",
      startedAt: new Date(),
      completedAt: new Date(),
      durationMs: 100,
    })).toBeNull();
  });

  it("calculates code access statistics", async () => {
    mocks.find.mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          successful: true,
          formsCompleted: [{ formId: "form-1" }],
          totalSessionDurationMs: 100,
          accessedAt: new Date("2026-09-26T08:00:00.000Z"),
        },
        {
          successful: false,
          formsCompleted: [],
          totalSessionDurationMs: 300,
          accessedAt: new Date("2026-09-25T08:00:00.000Z"),
        },
      ]),
    });

    await expect(codeAccessLogRepository.getCodeAccessStatistics("CASE-01")).resolves.toEqual({
      totalAccesses: 2,
      successfulSessions: 1,
      totalFormsCompleted: 1,
      averageSessionDuration: 200,
      lastAccessedAt: new Date("2026-09-26T08:00:00.000Z"),
    });
  });
});
