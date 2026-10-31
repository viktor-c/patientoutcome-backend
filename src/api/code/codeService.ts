import { ServiceResponse } from "@/common/models/serviceResponse";
import { consultationRepository } from "@/api/consultation/consultationRepository";
import { logger } from "@/common/utils/logger";
import { StatusCodes } from "http-status-codes";
import { buildConsultationAccessWindow } from "@/api/consultation/consultationAccessWindow";
import { FormModel } from "@/api/form/formModel";
import { FormRepository } from "@/api/form/formRepository";
import type { Code } from "./codeModel";
import { CodeRepository } from "./codeRepository";
import { CodeAccessLogRepository } from "./codeAccessLogRepository";
import type { CodeAccessLog, FormCompletionLog } from "./codeAccessLogModel";
import { isExpiringWithinMonths, getDepartmentCaseCodeValidity } from "./caseCodeValidityUtils";

const formRepository = new FormRepository();
const codeAccessLogRepository = new CodeAccessLogRepository();
export { DEFAULT_CODE_LIFE_MS, parseCodeLifeToMs } from "./codeLifeUtils";

function isCodeExpired(codeDocument: Code): boolean {
  if (!codeDocument.expiresOn) return false;
  return new Date(codeDocument.expiresOn).getTime() < Date.now();
}

async function resolveActiveConsultationForCode(codeDocument: Code) {
  if (isCodeExpired(codeDocument)) {
    return null;
  }

  if (codeDocument.consultationId) {
    const consultation = await consultationRepository.getConsultationById(codeDocument.consultationId.toString());
    if (!consultation) {
      return null;
    }

    // If ignoreAccessWindow is true, skip the access window check
    if (codeDocument.ignoreAccessWindow) {
      return consultation;
    }

    const accessWindow = await buildConsultationAccessWindow(consultation);
    if (!accessWindow?.isActive) {
      return null;
    }

    return consultation;
  }

  if (!codeDocument.patientCaseId) {
    return null;
  }

  const consultations = await consultationRepository.getAllConsultations(codeDocument.patientCaseId.toString());
  if (!Array.isArray(consultations) || consultations.length === 0) {
    return null;
  }

  const now = new Date().getTime();
  const activeConsultations = (
    await Promise.all(
      consultations.map(async (consultation) => ({
        consultation,
        accessWindow: await buildConsultationAccessWindow(consultation),
      })),
    )
  )
    .filter((entry) => entry.accessWindow?.isActive)
    .sort((left, right) => {
      const leftTime = new Date(left.consultation.dateAndTime || 0).getTime();
      const rightTime = new Date(right.consultation.dateAndTime || 0).getTime();
      return Math.abs(leftTime - now) - Math.abs(rightTime - now);
    });

  if (activeConsultations.length === 0) {
    return null;
  }

  return activeConsultations[0]?.consultation || null;
}

type CodeAvailabilitySnapshot = {
  hasActiveConsultation: boolean;
  hasAnyConsultations: boolean;
  nextConsultationDate: string | null;
  nextAccessWindowStart: string | null;
  notificationsAvailable: boolean;
};

async function getCodeAvailabilitySnapshot(codeDocument: Code): Promise<CodeAvailabilitySnapshot> {
  const now = Date.now();

  const consultations: unknown[] = [];
  if (codeDocument.consultationId) {
    const consultation = await consultationRepository.getConsultationById(codeDocument.consultationId.toString());
    if (consultation) {
      consultations.push(consultation);
    }
  } else if (codeDocument.patientCaseId) {
    const caseConsultations = await consultationRepository.getAllConsultations(codeDocument.patientCaseId.toString());
    if (Array.isArray(caseConsultations)) {
      consultations.push(...caseConsultations);
    }
  }

  if (consultations.length === 0) {
    return {
      hasActiveConsultation: false,
      hasAnyConsultations: false,
      nextConsultationDate: null,
      nextAccessWindowStart: null,
      notificationsAvailable: Boolean(codeDocument.patientCaseId),
    };
  }

  const withAccessWindow = (
    await Promise.all(
      consultations.map(async (consultation) => ({
        consultation,
        accessWindow: await buildConsultationAccessWindow(consultation),
      })),
    )
  ).filter((entry) => entry.accessWindow);

  const hasActiveConsultation = withAccessWindow.some((entry) => entry.accessWindow?.isActive);
  const nextConsultation = withAccessWindow
    .filter((entry) => {
      const activeFrom = entry.accessWindow?.activeFrom ? new Date(entry.accessWindow.activeFrom).getTime() : NaN;
      return Number.isFinite(activeFrom) && activeFrom > now;
    })
    .sort((left, right) => {
      const leftTime = new Date(left.accessWindow?.activeFrom || 0).getTime();
      const rightTime = new Date(right.accessWindow?.activeFrom || 0).getTime();
      return leftTime - rightTime;
    })[0];

  const nextConsultationDateRaw =
    nextConsultation?.consultation && typeof nextConsultation.consultation === "object"
      ? (nextConsultation.consultation as Record<string, unknown>).dateAndTime
      : null;

  return {
    hasActiveConsultation,
    hasAnyConsultations: true,
    nextConsultationDate:
      typeof nextConsultationDateRaw === "string"
        ? nextConsultationDateRaw
        : nextConsultationDateRaw instanceof Date
          ? nextConsultationDateRaw.toISOString()
          : null,
    nextAccessWindowStart: nextConsultation?.accessWindow?.activeFrom ?? null,
    notificationsAvailable: Boolean(codeDocument.patientCaseId) || consultations.length > 0,
  };
}

class CodeService {
  private codeRepository: CodeRepository;
  constructor(repository: CodeRepository = new CodeRepository()) {
    this.codeRepository = repository;
  }
  async findAll(): Promise<ServiceResponse<Code[] | null>> {
    try {
      const codes = await this.codeRepository.findAll();
      return ServiceResponse.success("Codes found", codes);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while retrieving codes.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async getAllAvailableCodes(): Promise<ServiceResponse<Code[]>> {
    try {
      const codes = await this.codeRepository.getAllAvailableCodes();
      return ServiceResponse.success("Available codes retrieved successfully", codes);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while retrieving available codes.",
        [],
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async activateCode(code: string, consultationId: string, ignoreAccessWindow = false): Promise<ServiceResponse<Code | null>> {
    try {
      const foundCode = await this.codeRepository.activateCode(code, consultationId, ignoreAccessWindow);
      if (typeof foundCode === "string") {
        if (foundCode === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        } else if (foundCode === "Code already activated") {
          return ServiceResponse.failure("Code already activated", null, StatusCodes.CONFLICT);
        } else if (foundCode === "Consultation not found") {
          return ServiceResponse.failure("Consultation not found", null, StatusCodes.NOT_FOUND);
        } else if (foundCode === "Consultation already has an active code") {
          return ServiceResponse.failure("Consultation already has an active code", null, StatusCodes.CONFLICT);
        }
      } else if (foundCode === null) {
        return ServiceResponse.failure("Internal code not found", null, StatusCodes.NOT_FOUND);
      }
      if (typeof foundCode === "object" && foundCode !== null) {
        return ServiceResponse.success("Code activated successfully", foundCode);
      }
      return ServiceResponse.failure("Unexpected error occurred", null, StatusCodes.INTERNAL_SERVER_ERROR);
    } catch (error) {
      logger.error({ error }, "Error activating code");
      return ServiceResponse.failure(
        "An error occurred while activating the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async activateCodeForPatientCase(code: string, caseId: string): Promise<ServiceResponse<Code | null>> {
    try {
      const foundCode = await this.codeRepository.activateCodeForPatientCase(code, caseId);
      if (typeof foundCode === "string") {
        if (foundCode === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        } else if (foundCode === "Code already activated") {
          return ServiceResponse.failure("Code already activated", null, StatusCodes.CONFLICT);
        } else if (foundCode === "Patient case not found") {
          return ServiceResponse.failure("Patient case not found", null, StatusCodes.NOT_FOUND);
        } else if (foundCode === "Patient case already has an active code") {
          return ServiceResponse.failure("Patient case already has an active code", null, StatusCodes.CONFLICT);
        }
      } else if (foundCode === null) {
        return ServiceResponse.failure("Internal code not found", null, StatusCodes.NOT_FOUND);
      }
      if (typeof foundCode === "object" && foundCode !== null) {
        return ServiceResponse.success("Code activated successfully", foundCode);
      }
      return ServiceResponse.failure("Unexpected error occurred", null, StatusCodes.INTERNAL_SERVER_ERROR);
    } catch (error) {
      logger.error({ error }, "Error activating code for patient case");
      return ServiceResponse.failure(
        "An error occurred while activating the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async getActiveCodeForPatientCase(caseId: string): Promise<ServiceResponse<Code | null>> {
    try {
      const code = await this.codeRepository.getActiveCodeByPatientCaseId(caseId);
      if (!code) {
        return ServiceResponse.failure("No active code for patient case", null, StatusCodes.NOT_FOUND);
      }
      return ServiceResponse.success("Code retrieved successfully", code);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while retrieving active case code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async deactivateCode(code: string): Promise<ServiceResponse<Code | null>> {
    try {
      const foundCode = await this.codeRepository.deactivateCode(code);
      if (typeof foundCode === "object" && foundCode !== null) {
        return ServiceResponse.success("Code deactivated successfully", foundCode);
      }
      return ServiceResponse.failure("Unexpected error occurred", null, StatusCodes.INTERNAL_SERVER_ERROR);
    } catch (error) {
      if (typeof error === "string") {
        if (error === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        } else if (error === "Code already deactivated") {
          return ServiceResponse.failure("Code already deactivated", null, StatusCodes.CONFLICT);
        }
      } else if (error === null) {
        return ServiceResponse.failure("External code not found", null, StatusCodes.NOT_FOUND);
      }

      return ServiceResponse.failure(
        "An unknown error occurred while deactivating the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async renewCode(code: string): Promise<ServiceResponse<Code | null>> {
    try {
      const renewedCode = await this.codeRepository.renewCode(code);
      if (typeof renewedCode === "string") {
        if (renewedCode === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        }
        if (renewedCode === "Code is not active") {
          return ServiceResponse.failure("Code is not active", null, StatusCodes.CONFLICT);
        }
      }

      if (renewedCode && typeof renewedCode === "object") {
        return ServiceResponse.success("Code renewed successfully", renewedCode);
      }

      return ServiceResponse.failure("Unexpected error occurred", null, StatusCodes.INTERNAL_SERVER_ERROR);
    } catch (error) {
      logger.error({ error }, "Error renewing code");
      return ServiceResponse.failure("An error occurred while renewing the code.", null, StatusCodes.INTERNAL_SERVER_ERROR);
    }
  }

  async setCodeActivationStart(code: string, activatedOn: Date): Promise<ServiceResponse<Code | null>> {
    try {
      const updatedCode = await this.codeRepository.setCodeActivationStart(code, activatedOn);
      if (typeof updatedCode === "string") {
        if (updatedCode === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        }
        if (updatedCode === "Code is not linked") {
          return ServiceResponse.failure("Code is not linked", null, StatusCodes.CONFLICT);
        }
      }

      if (updatedCode && typeof updatedCode === "object") {
        return ServiceResponse.success("Code activation start updated successfully", updatedCode);
      }

      return ServiceResponse.failure("Unexpected error occurred", null, StatusCodes.INTERNAL_SERVER_ERROR);
    } catch (error) {
      logger.error({ error }, "Error updating code activation start");
      return ServiceResponse.failure(
        "An error occurred while updating the code activation start.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }
  async updateCodeValidity(
    code: string,
    activatedOn: Date,
    expiresOn: Date,
  ): Promise<ServiceResponse<Code | null>> {
    try {
      const updatedCode = await this.codeRepository.updateCodeValidity(code, activatedOn, expiresOn);
      if (typeof updatedCode === "string") {
        if (updatedCode === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        }
        if (updatedCode === "Code is not linked") {
          return ServiceResponse.failure("Code is not linked", null, StatusCodes.CONFLICT);
        }
      }

      if (updatedCode && typeof updatedCode === "object") {
        return ServiceResponse.success("Code validity updated successfully", updatedCode);
      }

      return ServiceResponse.failure("Unexpected error occurred", null, StatusCodes.INTERNAL_SERVER_ERROR);
    } catch (error) {
      logger.error({ error }, "Error updating code validity");
      return ServiceResponse.failure(
        "An error occurred while updating code validity.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }
  async addCodes(
    numberOfCodes: number,
    consultationDate?: Date
  ): Promise<ServiceResponse<Code[] | null>> {
    try {
      // this should not happen, because zod already validates the input
      // but we keep it here just in case
      // to ensure that we do not try to create an invalid number of codes
      if (Number.isNaN(numberOfCodes) || numberOfCodes <= 0 || numberOfCodes > 10) {
        return ServiceResponse.failure("Invalid number of codes specified", null, StatusCodes.BAD_REQUEST);
      }
      const codes = await this.codeRepository.createMultipleCodes(
        numberOfCodes,
        consultationDate
      );
      if (codes.length === 0) {
        return ServiceResponse.failure("No codes were created", null, StatusCodes.INTERNAL_SERVER_ERROR);
      }
      return ServiceResponse.created("Codes created successfully", codes);
    } catch (error) {
      logger.error({ error }, "Error adding codes");
      return ServiceResponse.failure("An error occurred while adding codes.", null, StatusCodes.INTERNAL_SERVER_ERROR);
    }
  }

  async deleteCode(code: string): Promise<ServiceResponse<null>> {
    try {
      const result = await this.codeRepository.deleteCode(code);
      return ServiceResponse.noContent("Code deleted successfully", null);
    } catch (error) {
      if (typeof error === "string") {
        if (error === "Code not found") return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
      }
      return ServiceResponse.failure(
        "An error occurred while deleting the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async getCode(code: string): Promise<ServiceResponse<Code | null>> {
    try {
      const codeDocument = await this.codeRepository.findByCode(code);
      if (!codeDocument) {
        return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
      }
      return ServiceResponse.success("Code retrieved successfully", codeDocument);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while retrieving the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   *
   * @param internalCode
   * @returns
   */
  async getCodeById(id: string): Promise<ServiceResponse<Code | null>> {
    try {
      const code = await this.codeRepository.findById(id);
      if (!code) {
        return ServiceResponse.failure("Internal code not found", null, StatusCodes.NOT_FOUND);
      }
      return ServiceResponse.success("Code retrieved successfully", code);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while retrieving the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async getAllCodes(): Promise<ServiceResponse<Code[] | null>> {
    try {
      const codes = await this.codeRepository.findAll();
      return ServiceResponse.success("Codes retrieved successfully", codes);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while retrieving the codes.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async validateCode(code: string): Promise<ServiceResponse<boolean>> {
    try {
      const codeDocument = await this.codeRepository.findByCode(code);
      if (!codeDocument) {
        return ServiceResponse.failure("Code not found", false, StatusCodes.NOT_FOUND);
      }

      // Check if code is archived
      if (codeDocument.archivedOn) {
        return ServiceResponse.failure("Code has been archived and is no longer valid", false, StatusCodes.FORBIDDEN);
      }

      if (!codeDocument.activatedOn) {
        return ServiceResponse.failure("Code is not active", false, StatusCodes.BAD_REQUEST);
      }

      if (isCodeExpired(codeDocument)) {
        return ServiceResponse.failure("Code is expired", false, StatusCodes.BAD_REQUEST);
      }

      const consultation = await resolveActiveConsultationForCode(codeDocument);
      if (!consultation) {
        return ServiceResponse.failure(
          "Consultation is not currently active for external form access",
          false,
          StatusCodes.BAD_REQUEST,
        );
      }

      return ServiceResponse.success("Code is valid", true);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while checking the external code.",
        false,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async getCodeAvailability(code: string): Promise<ServiceResponse<CodeAvailabilitySnapshot | null>> {
    try {
      const codeDocument = await this.codeRepository.findByCode(code);
      if (!codeDocument) {
        return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
      }

      if (codeDocument.archivedOn) {
        return ServiceResponse.failure("Code has been archived and is no longer valid", null, StatusCodes.FORBIDDEN);
      }

      if (!codeDocument.activatedOn) {
        return ServiceResponse.failure("Code is not active", null, StatusCodes.BAD_REQUEST);
      }

      if (isCodeExpired(codeDocument)) {
        return ServiceResponse.failure("Code is expired", null, StatusCodes.BAD_REQUEST);
      }

      const availability = await getCodeAvailabilitySnapshot(codeDocument);
      return ServiceResponse.success("Code availability retrieved successfully", availability);
    } catch (error) {
      return ServiceResponse.failure(
        "An error occurred while checking the code availability.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async resetConsultationFormsByCode(code: string): Promise<ServiceResponse<{ recreatedCount: number } | null>> {
    try {
      const codeDocument = await this.codeRepository.findByCode(code);
      if (!codeDocument) {
        return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
      }

      if (!codeDocument.consultationId) {
        return ServiceResponse.failure("Code is not linked to a consultation", null, StatusCodes.CONFLICT);
      }

      const consultationId = codeDocument.consultationId.toString();

      // Find all active forms for this consultation and remember their template IDs and caseId
      const existingForms = await FormModel.find({ consultationId, deletedAt: null }).lean();

      if (existingForms.length === 0) {
        return ServiceResponse.success("No forms found for this consultation", { recreatedCount: 0 });
      }

      // Collect unique (caseId, formTemplateId) pairs to recreate
      type FormSeed = { caseId: string; formTemplateId: string };
      const toRecreate: FormSeed[] = existingForms
        .filter((f) => f.formTemplateId)
        .map((f) => ({
          caseId: f.caseId?.toString() ?? "",
          formTemplateId: f.formTemplateId?.toString() ?? "",
        }))
        .filter((f) => f.caseId && f.formTemplateId);

      // Hard-delete the old form documents
      await FormModel.deleteMany({ consultationId, deletedAt: null });

      // Recreate each form fresh from its template
      let recreatedCount = 0;
      const recreatedFormIds: string[] = [];
      for (const seed of toRecreate) {
        try {
          const recreatedForm = await formRepository.createFormByTemplateId(seed.caseId, consultationId, seed.formTemplateId);
          if (recreatedForm?._id) {
            recreatedFormIds.push(recreatedForm._id.toString());
          }
          recreatedCount++;
        } catch (err) {
          logger.error({ err, consultationId, ...seed }, "Failed to recreate form during consultation reset");
        }
      }

      await consultationRepository.updateConsultation(consultationId, { proms: recreatedFormIds });

      return ServiceResponse.success("Consultation forms reset successfully", { recreatedCount });
    } catch (error) {
      logger.error({ error }, "Error resetting consultation forms by code");
      return ServiceResponse.failure(
        "An error occurred while resetting consultation forms.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Archive a code instead of deleting it
   */
  async archiveCode(code: string, userId?: string): Promise<ServiceResponse<Code | null>> {
    try {
      const result = await this.codeRepository.archiveCode(code, userId);

      if (typeof result === "string") {
        if (result === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        }
        if (result === "Code is already archived") {
          return ServiceResponse.failure("Code is already archived", null, StatusCodes.CONFLICT);
        }
        return ServiceResponse.failure(result, null, StatusCodes.BAD_REQUEST);
      }

      return ServiceResponse.success("Code archived successfully", result);
    } catch (error) {
      logger.error({ error, code }, "Error archiving code");
      return ServiceResponse.failure(
        "An error occurred while archiving the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Restore an archived code
   */
  async restoreCode(code: string): Promise<ServiceResponse<Code | null>> {
    try {
      const result = await this.codeRepository.restoreCode(code);

      if (typeof result === "string") {
        if (result === "Code not found") {
          return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
        }
        if (result === "Code is not archived") {
          return ServiceResponse.failure("Code is not archived", null, StatusCodes.CONFLICT);
        }
        return ServiceResponse.failure(result, null, StatusCodes.BAD_REQUEST);
      }

      return ServiceResponse.success("Code restored successfully", result);
    } catch (error) {
      logger.error({ error, code }, "Error restoring code");
      return ServiceResponse.failure(
        "An error occurred while restoring the code.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Get access logs for a specific code
   */
  async getCodeAccessLogs(code: string): Promise<ServiceResponse<CodeAccessLog[]>> {
    try {
      const logs = await codeAccessLogRepository.getAccessLogsByCode(code);
      return ServiceResponse.success("Access logs retrieved successfully", logs);
    } catch (error) {
      logger.error({ error, code }, "Error retrieving access logs");
      return ServiceResponse.failure(
        "An error occurred while retrieving access logs.",
        [],
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Get access statistics for a code
   */
  async getCodeAccessStatistics(code: string): Promise<ServiceResponse<{
    totalAccesses: number;
    successfulSessions: number;
    totalFormsCompleted: number;
    averageSessionDuration: number;
    lastAccessedAt?: Date;
  }>> {
    try {
      const stats = await codeAccessLogRepository.getCodeAccessStatistics(code);
      return ServiceResponse.success("Access statistics retrieved successfully", stats);
    } catch (error) {
      logger.error({ error, code }, "Error retrieving access statistics");
      return ServiceResponse.failure(
        "An error occurred while retrieving access statistics.",
        {
          totalAccesses: 0,
          successfulSessions: 0,
          totalFormsCompleted: 0,
          averageSessionDuration: 0,
        },
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Create an access log when a code is used
   */
  async createCodeAccessLog(data: {
    codeId: string;
    code: string;
    patientCaseId: string;
    consultationId?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<ServiceResponse<CodeAccessLog | null>> {
    try {
      const accessLog = await codeAccessLogRepository.createAccessLog(data);
      return ServiceResponse.success("Access log created successfully", accessLog);
    } catch (error) {
      logger.error({ error, data }, "Error creating access log");
      return ServiceResponse.failure(
        "An error occurred while creating access log.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Add form completion to an access log
   */
  async addFormCompletionToAccessLog(
    accessLogId: string,
    formCompletion: FormCompletionLog
  ): Promise<ServiceResponse<CodeAccessLog | null>> {
    try {
      const updatedLog = await codeAccessLogRepository.addFormCompletion(accessLogId, formCompletion);
      if (!updatedLog) {
        return ServiceResponse.failure("Access log not found", null, StatusCodes.NOT_FOUND);
      }
      return ServiceResponse.success("Form completion added successfully", updatedLog);
    } catch (error) {
      logger.error({ error, accessLogId, formCompletion }, "Error adding form completion");
      return ServiceResponse.failure(
        "An error occurred while adding form completion.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Complete an access session
   */
  async completeAccessSession(
    accessLogId: string,
    successful = true
  ): Promise<ServiceResponse<CodeAccessLog | null>> {
    try {
      const completedLog = await codeAccessLogRepository.completeSession(accessLogId, successful);
      if (!completedLog) {
        return ServiceResponse.failure("Access log not found", null, StatusCodes.NOT_FOUND);
      }
      return ServiceResponse.success("Session completed successfully", completedLog);
    } catch (error) {
      logger.error({ error, accessLogId }, "Error completing session");
      return ServiceResponse.failure(
        "An error occurred while completing session.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Get all case-level access codes expiring within the specified number of months
   */
  async getExpiringCaseCodes(months = 6): Promise<ServiceResponse<Code[]>> {
    try {
      const codes = await this.codeRepository.findAll();
      if (!codes) {
        return ServiceResponse.success("No codes found", []);
      }

      // Filter to case-level codes (have patientCaseId but no consultationId)
      // that are active and expiring within the specified months
      const now = new Date();
      const expiringCodes = codes.filter((code) => {
        // Must be a case-level code
        if (!code.patientCaseId || code.consultationId) return false;

        // Must be activated
        if (!code.activatedOn) return false;

        // Must have an expiration date
        if (!code.expiresOn) return false;

        // Must not be archived
        if (code.archivedOn) return false;

        // Must not be already expired
        if (new Date(code.expiresOn) <= now) return false;

        // Check if expiring within specified months
        return isExpiringWithinMonths(code.expiresOn, months);
      });

      return ServiceResponse.success(
        `Found ${expiringCodes.length} case codes expiring within ${months} months`,
        expiringCodes
      );
    } catch (error) {
      logger.error({ error, months }, "Error retrieving expiring case codes");
      return ServiceResponse.failure(
        "An error occurred while retrieving expiring codes.",
        [],
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Extend the expiration date of a case-level code using the configured validity period
   */
  async extendCaseCodeExpiration(codeString: string): Promise<ServiceResponse<Code | null>> {
    try {
      const code = await this.codeRepository.findByCode(codeString);
      if (!code) {
        return ServiceResponse.failure("Code not found", null, StatusCodes.NOT_FOUND);
      }

      // Must be a case-level code
      if (!code.patientCaseId || code.consultationId) {
        return ServiceResponse.failure(
          "Can only extend case-level codes (not consultation codes)",
          null,
          StatusCodes.BAD_REQUEST,
        );
      }

      // Must be activated
      if (!code.activatedOn) {
        return ServiceResponse.failure("Code is not activated", null, StatusCodes.BAD_REQUEST);
      }

      // Must not be archived
      if (code.archivedOn) {
        return ServiceResponse.failure("Cannot extend archived code", null, StatusCodes.BAD_REQUEST);
      }

      // Get the department to determine validity period
      const departmentId = await this.codeRepository.resolveDepartmentIdForCode(code);

      // Calculate new expiration from now (not from old expiration)
      const newExpiresOn = await getDepartmentCaseCodeValidity(departmentId, new Date());

      const extended = await this.codeRepository.updateCode(codeString, { expiresOn: newExpiresOn });
      if (!extended) {
        return ServiceResponse.failure("Failed to extend code", null, StatusCodes.INTERNAL_SERVER_ERROR);
      }

      logger.info(
        {
          code: codeString,
          oldExpiresOn: code.expiresOn,
          newExpiresOn,
          departmentId,
        },
        "Case code expiration extended"
      );

      return ServiceResponse.success("Code expiration extended successfully", extended);
    } catch (error) {
      logger.error({ error, codeString }, "Error extending code expiration");
      return ServiceResponse.failure(
        "An error occurred while extending code expiration.",
        null,
        StatusCodes.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

export const codeService = new CodeService();
