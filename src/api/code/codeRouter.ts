/**
 * @file Form Access Code Router
 * @module api/code
 * @description Manages time-limited access codes for patients to complete forms remotely. Generates, activates,
 * deactivates, and validates codes that link to specific consultations. Enables secure, unauthenticated patient
 * access to assigned questionnaires via unique URLs.
 */

import { createApiResponses } from "@/api-docs/openAPIResponseBuilders";
import { ValidationErrorsSchema } from "@/common/models/serviceResponse";
import { commonValidations } from "@/common/utils/commonValidation";
import { validateRequest } from "@/common/utils/httpHandlers";
import { AclMiddleware } from "@/common/middleware/globalAclMiddleware";
import { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { Router } from "express";
import { z } from "zod";
import { ConsultationWithFormsSchema } from "../consultation/consultationModel";
import { codeController } from "./codeController";
import {
  ActivateCodeForCaseSchema,
  ActivateCodeSchema,
  ArchiveCodeSchema,
  CodeSchema,
  CreateCodeSchema,
  DeleteCodeSchema,
  ExternalCodeSchema,
  GetCodeAccessLogsSchema,
  GetCodeSchema,
  ResetConsultationFormsByCodeSchema,
  RenewCodeSchema,
  RestoreCodeSchema,
  SetCodeActivationStartSchema,
  UpdateCodeValiditySchema,
} from "./codeModel";

// Initialize OpenAPI registry
export const codeRegistry = new OpenAPIRegistry();
export const formAccessCodeRouter: Router = Router();

// Create the Code schema with populated consultation for OpenAPI (used by findAllCodes)
const CodeWithConsultationSchema = CodeSchema.extend({
  consultationId: ConsultationWithFormsSchema.optional(),
});

// Create the Code response schema for activate/deactivate operations
// These operations return a Code WITHOUT _id and with consultationId as a string (not populated)
const CodeResponseSchema = CodeSchema.omit({ _id: true }).extend({
  consultationId: z.string().optional(),
});
const CodeAvailabilitySchema = z.object({
  hasActiveConsultation: z.boolean(),
  hasAnyConsultations: z.boolean(),
  nextConsultationDate: z.string().nullable(),
  nextAccessWindowStart: z.string().nullable(),
  notificationsAvailable: z.boolean(),
});

// Register the Code schema
codeRegistry.register("Code", CodeSchema);
codeRegistry.register("CodeWithConsultation", CodeWithConsultationSchema);
codeRegistry.register("CodeResponse", CodeResponseSchema);

// Route to find all codes
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/all",
  tags: ["Code"],
  operationId: "findAllCodes",
  summary: "Retrieve all codes",
  description: "Retrieve all codes from the database.",
  responses: createApiResponses([
    { schema: z.array(CodeWithConsultationSchema), description: "Codes retrieved successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "An error occurred", statusCode: 500 },
  ]),
});
formAccessCodeRouter.get("/all", codeController.findAllCodes.bind(codeController));

// Route to find all available codes
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/all-available",
  tags: ["Code"],
  operationId: "getAllAvailableCodes",
  summary: "Get all available codes",
  description: "Retrieve all available (non-activated) codes from the database.",
  responses: createApiResponses([
    {
      schema: z.array(CodeWithConsultationSchema),
      description: "Available codes retrieved successfully",
      statusCode: 200,
    },
    { schema: z.object({ message: z.string() }), description: "An error occurred", statusCode: 500 },
  ]),
});
formAccessCodeRouter.get("/all-available", codeController.getAllAvailableCodes);

// Route to activate a code by its code and link it to a consultation id
codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/activate/{code}/consultation/{consultationId}",
  tags: ["Code"],
  operationId: "activateCode",
  summary: "Activate a code",
  description: "Activate a code by its code.",
  request: { 
    params: ActivateCodeSchema.shape.params,
    body: {
      content: {
        'application/json': {
          schema: ActivateCodeSchema.shape.body,
        },
      },
    },
  },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code activated successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Consultation not found", statusCode: 404 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
    { schema: z.object({ message: z.string() }), description: "Internal server error", statusCode: 500 },
    { schema: z.object({ message: z.string() }), description: "Code already activated", statusCode: 409 },
  ]),
});
formAccessCodeRouter.put(
  "/activate/:code/consultation/:consultationId",
  validateRequest(ActivateCodeSchema),
  codeController.activateCode,
);

codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/activate/{code}/case/{caseId}",
  tags: ["Code"],
  operationId: "activateCodeForCase",
  summary: "Activate a code for a patient case",
  description: "Activate a code and link it to a patient case so it can be reused for consultations in that case.",
  request: { params: ActivateCodeForCaseSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code activated successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Patient case not found", statusCode: 404 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
    { schema: z.object({ message: z.string() }), description: "Code already activated", statusCode: 409 },
  ]),
});
formAccessCodeRouter.put(
  "/activate/:code/case/:caseId",
  validateRequest(ActivateCodeForCaseSchema),
  codeController.activateCodeForCase,
);

codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/active/case/{caseId}",
  tags: ["Code"],
  operationId: "getActiveCodeForCase",
  summary: "Get active code for patient case",
  description: "Retrieve the currently active code linked to a patient case.",
  request: { params: z.object({ caseId: commonValidations.id }) },
  responses: createApiResponses([
    { schema: CodeWithConsultationSchema, description: "Code retrieved successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "No active code for patient case", statusCode: 404 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
  ]),
});
formAccessCodeRouter.get(
  "/active/case/:caseId",
  validateRequest(z.object({ params: z.object({ caseId: commonValidations.id }) })),
  codeController.getActiveCodeForCase,
);

// Route to deactivate a code
codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/deactivate/{code}",
  tags: ["Code"],
  operationId: "deactivateCode",
  summary: "Deactivate a code",
  description: "Deactivate a code by its code.",
  request: { params: GetCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code deactivated successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
    { schema: z.object({ message: z.string() }), description: "Internal server error", statusCode: 500 },
  ]),
});
formAccessCodeRouter.put("/deactivate/:code", validateRequest(GetCodeSchema), codeController.deactivateCode);

codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/renew/{code}",
  tags: ["Code"],
  operationId: "renewCode",
  summary: "Renew code validity",
  description: "Extend the validity of an already activated code by the configured department default duration.",
  request: { params: RenewCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code renewed successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code is not active", statusCode: 409 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
  ]),
});
formAccessCodeRouter.put("/renew/:code", validateRequest(RenewCodeSchema), codeController.renewCode);

codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/activation-start/{code}",
  tags: ["Code"],
  operationId: "setCodeActivationStart",
  summary: "Set code activation start",
  description: "Set when a code starts being valid and recalculate expiry from department code-life settings.",
  request: {
    params: SetCodeActivationStartSchema.shape.params,
    body: {
      content: {
        "application/json": {
          schema: SetCodeActivationStartSchema.shape.body,
        },
      },
    },
  },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code activation start updated successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code is not linked", statusCode: 409 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
  ]),
});
formAccessCodeRouter.put(
  "/activation-start/:code",
  validateRequest(SetCodeActivationStartSchema),
  codeController.setCodeActivationStart,
);

codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/validity/{code}",
  tags: ["Code"],
  operationId: "updateCodeValidity",
  summary: "Update code validity period",
  description: "Set custom activation and expiration dates for a code's validity period.",
  request: {
    params: UpdateCodeValiditySchema.shape.params,
    body: {
      content: {
        "application/json": {
          schema: UpdateCodeValiditySchema.shape.body,
        },
      },
    },
  },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code validity updated successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code is not linked", statusCode: 409 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
  ]),
});
formAccessCodeRouter.put(
  "/validity/:code",
  validateRequest(UpdateCodeValiditySchema),
  codeController.updateCodeValidity,
);

codeRegistry.registerPath({
  method: "post",
  path: "/form-access-code/reset-consultation/{code}",
  tags: ["Code"],
  operationId: "resetConsultationFormsByCode",
  summary: "Reset consultation forms by code",
  description: "Reset all forms of the consultation linked to the given form-access code.",
  request: { params: ResetConsultationFormsByCodeSchema.shape.params },
  responses: createApiResponses([
    {
      schema: z.object({ recreatedCount: z.number() }),
      description: "Consultation forms reset successfully",
      statusCode: 200,
    },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code is not linked", statusCode: 409 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
  ]),
});
formAccessCodeRouter.post(
  "/reset-consultation/:code",
  validateRequest(ResetConsultationFormsByCodeSchema),
  codeController.resetConsultationFormsByCode,
);

// Route to add new codes
codeRegistry.registerPath({
  method: "post",
  path: "/form-access-code/addCodes",
  tags: ["Code"],
  operationId: "addCodes",
  summary: "Get new form access codes",
  description: "The backend creates a number of new codes and returns them",
  request: {
    body: {
      content: {
        "application/json": {
          schema: CreateCodeSchema.shape.body,
        },
      },
    },
  },
  responses: createApiResponses([
    { schema: z.array(CodeWithConsultationSchema), description: "Code created successfully", statusCode: 201 },
    { schema: ValidationErrorsSchema, description: "Validation error", statusCode: 400 },
  ]),
});
formAccessCodeRouter.post("/addCodes", validateRequest(CreateCodeSchema), codeController.addCodes);

// Route to delete a code by code, can be code or internal code
codeRegistry.registerPath({
  method: "delete",
  path: "/form-access-code/{code}",
  tags: ["Code"],
  operationId: "deleteCode",
  summary: "Delete a code",
  description: "Delete a code by its code.",
  request: { params: DeleteCodeSchema },
  responses: createApiResponses([
    { schema: z.null(), description: "Code deleted successfully", statusCode: 204 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
  ]),
});
formAccessCodeRouter.delete(
  "/:code",
  validateRequest(z.object({ params: DeleteCodeSchema })),
  codeController.deleteCode,
);

// Route to check if code is valid
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/validate/{code}",
  tags: ["Code"],
  operationId: "isValidCode",
  summary: "Check if code is valid",
  description: "Check if a code is valid and not already used.",
  request: { params: ExternalCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: z.object({ message: z.string() }), description: "Code is valid", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code invalid", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 400 },
    { schema: z.object({ message: z.string() }), description: "Internal server error", statusCode: 500 },
  ]),
});
formAccessCodeRouter.get("/validate/:code", validateRequest(ExternalCodeSchema), codeController.validateCode);

codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/availability/{code}",
  tags: ["Code"],
  operationId: "getCodeAvailability",
  summary: "Get code availability details",
  description:
    "Provides consultation availability details for unauthenticated patient flow when a code is valid but no consultation is currently active.",
  request: { params: ExternalCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeAvailabilitySchema, description: "Code availability retrieved successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code invalid", statusCode: 400 },
    { schema: z.object({ message: z.string() }), description: "Code archived", statusCode: 403 },
  ]),
});
formAccessCodeRouter.get(
  "/availability/:code",
  validateRequest(ExternalCodeSchema),
  codeController.getCodeAvailability.bind(codeController),
);

// Route to get a code by code
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/{code}",
  tags: ["Code"],
  operationId: "getCode",
  summary: "Get detail for the given code",
  description: "Retrieve details for a code",
  request: { params: GetCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeWithConsultationSchema, description: "Code retrieved successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
  ]),
});
formAccessCodeRouter.get("/:code", validateRequest(GetCodeSchema), codeController.getCode);

// Route to get a code by internalCode, which is the id
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/byId/{id}",
  tags: ["Code"],
  operationId: "getCodeByInternalCode",
  summary: "Get a code by internalCode",
  description: "Retrieve a code by its internal code, same as the id of the code.",
  request: { params: z.object({ id: commonValidations.id }) },
  responses: createApiResponses([
    { schema: CodeWithConsultationSchema, description: "Code retrieved successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
  ]),
});
formAccessCodeRouter.get(
  "/byId/:id",
  validateRequest(z.object({ params: z.object({ id: commonValidations.id }) })),
  codeController.getCodeById,
);

// Route to archive a code
codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/{code}/archive",
  tags: ["Code"],
  operationId: "archiveCode",
  summary: "Archive a code",
  description: "Archive a code instead of deleting it. Archived codes cannot be used but can be restored.",
  request: { params: ArchiveCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code archived successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code is already archived", statusCode: 409 },
  ]),
});
formAccessCodeRouter.put("/:code/archive", validateRequest(ArchiveCodeSchema), codeController.archiveCode);

// Route to restore an archived code
codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/{code}/restore",
  tags: ["Code"],
  operationId: "restoreCode",
  summary: "Restore an archived code",
  description: "Restore a previously archived code, making it usable again.",
  request: { params: RestoreCodeSchema.shape.params },
  responses: createApiResponses([
    { schema: CodeResponseSchema, description: "Code restored successfully", statusCode: 200 },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Code is not archived", statusCode: 409 },
  ]),
});
formAccessCodeRouter.put("/:code/restore", validateRequest(RestoreCodeSchema), codeController.restoreCode);

// Route to get access logs for a code
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/{code}/access-logs",
  tags: ["Code"],
  operationId: "getCodeAccessLogs",
  summary: "Get access logs for a code",
  description: "Retrieve all access logs showing when and how a code was used.",
  request: { params: GetCodeAccessLogsSchema.shape.params },
  responses: createApiResponses([
    { 
      schema: z.array(z.object({
        codeId: z.string(),
        code: z.string(),
        patientCaseId: z.string(),
        consultationId: z.string().optional(),
        accessedAt: z.string(),
        sessionStartedAt: z.string(),
        sessionEndedAt: z.string().optional(),
        formsCompleted: z.array(z.object({
          formId: z.string(),
          formTemplateName: z.string(),
          startedAt: z.string(),
          completedAt: z.string(),
          durationMs: z.number(),
        })),
        totalSessionDurationMs: z.number().optional(),
        successful: z.boolean(),
        ipAddress: z.string().optional(),
        userAgent: z.string().optional(),
      })), 
      description: "Access logs retrieved successfully", 
      statusCode: 200 
    },
    { schema: z.object({ message: z.string() }), description: "An error occurred", statusCode: 500 },
  ]),
});
formAccessCodeRouter.get("/:code/access-logs", validateRequest(GetCodeAccessLogsSchema), codeController.getCodeAccessLogs);

// Route to get access statistics for a code
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/{code}/statistics",
  tags: ["Code"],
  operationId: "getCodeAccessStatistics",
  summary: "Get access statistics for a code",
  description: "Retrieve usage statistics for a code including total accesses, successful sessions, and average duration.",
  request: { params: GetCodeAccessLogsSchema.shape.params },
  responses: createApiResponses([
    { 
      schema: z.object({
        totalAccesses: z.number(),
        successfulSessions: z.number(),
        totalFormsCompleted: z.number(),
        averageSessionDuration: z.number(),
        lastAccessedAt: z.string().optional(),
      }), 
      description: "Statistics retrieved successfully", 
      statusCode: 200 
    },
    { schema: z.object({ message: z.string() }), description: "An error occurred", statusCode: 500 },
  ]),
});
formAccessCodeRouter.get("/:code/statistics", validateRequest(GetCodeAccessLogsSchema), codeController.getCodeAccessStatistics);

// Route to get case-level codes expiring soon
codeRegistry.registerPath({
  method: "get",
  path: "/form-access-code/expiring",
  tags: ["Code"],
  operationId: "getExpiringCaseCodes",
  summary: "Get case-level codes expiring soon",
  description: "Retrieve case-level access codes that will expire within the specified number of months (default 6).",
  request: {
    query: z.object({
      months: z.string().optional(),
    }),
  },
  responses: createApiResponses([
    {
      schema: z.array(z.object({
        code: z.string(),
        patientCaseId: z.string(),
        activatedOn: z.string(),
        expiresOn: z.string(),
        createdBy: z.string().optional(),
      })),
      description: "Expiring codes retrieved successfully",
      statusCode: 200,
    },
    { schema: z.object({ message: z.string() }), description: "An error occurred", statusCode: 500 },
  ]),
});
formAccessCodeRouter.get("/expiring", AclMiddleware("code-read"), codeController.getExpiringCaseCodes);

// Route to extend expiration of a case-level code
codeRegistry.registerPath({
  method: "put",
  path: "/form-access-code/{code}/extend",
  tags: ["Code"],
  operationId: "extendCaseCodeExpiration",
  summary: "Extend the expiration of a case-level code",
  description: "Extends the expiration date of a case-level access code using the configured validity period. Only works for case-level codes (not consultation codes).",
  request: { params: GetCodeAccessLogsSchema.shape.params },
  responses: createApiResponses([
    {
      schema: z.object({
        code: z.string(),
        patientCaseId: z.string(),
        activatedOn: z.string(),
        expiresOn: z.string(),
        createdBy: z.string().optional(),
      }),
      description: "Code expiration extended successfully",
      statusCode: 200,
    },
    { schema: z.object({ message: z.string() }), description: "Code not found", statusCode: 404 },
    { schema: z.object({ message: z.string() }), description: "Invalid operation (not a case code, archived, or not activated)", statusCode: 400 },
    { schema: z.object({ message: z.string() }), description: "An error occurred", statusCode: 500 },
  ]),
});
formAccessCodeRouter.put("/:code/extend", AclMiddleware("code-update"), codeController.extendCaseCodeExpiration);

export default formAccessCodeRouter;
