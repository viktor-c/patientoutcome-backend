import { StatusCodes } from "http-status-codes";
import request from "supertest";

import type { ServiceResponse } from "@/common/models/serviceResponse";
import { app } from "@/server";

describe("Health Check API endpoints", () => {
  it("GET / - success", async () => {
    const response = await request(app).get("/health-check");
    const result: ServiceResponse = response.body;

    expect(response.statusCode).toEqual(StatusCodes.OK);
    expect(result.success).toBeTruthy();
    expect(result.responseObject).toBeNull();
    expect(result.message).toEqual("Service is healthy");
  });

  it("GET /build-info - includes backend build metadata", async () => {
    const response = await request(app).get("/health-check/build-info");
    const result: ServiceResponse = response.body;
    const payload = result.responseObject as {
      appVersion: string;
      buildRef: string;
      builtAt: string | null;
      startedAt: string;
      imageName: string | null;
      imageTag: string | null;
      imageDigest: string | null;
    };

    expect(response.statusCode).toEqual(StatusCodes.OK);
    expect(result.success).toBeTruthy();
    expect(result.message).toEqual("Build information");
    expect(typeof payload.appVersion).toBe("string");
    expect(typeof payload.buildRef).toBe("string");
    expect(typeof payload.startedAt).toBe("string");
    expect(payload).toHaveProperty("imageName");
    expect(payload).toHaveProperty("imageTag");
    expect(payload).toHaveProperty("imageDigest");
  });
});
