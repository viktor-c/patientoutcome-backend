import { handleServiceResponse } from "@/common/utils/httpHandlers";
import { logger } from "@/server";
import type { Request, RequestHandler, Response } from "express";
import { codeService } from "./codeService";

/**
 * Form Access Code Controller
 * @class CodeController
 * @description Handles HTTP requests for form access code management including activation, deactivation, and validation
 */
class CodeController {
  /**
   * Activate a form access code for a consultation
   * @route PUT /form-access-code/:code/activate/:consultationId
   * @param {Request} req - Express request with code and consultationId in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with activated code or error
   * @description Links a form access code to a consultation and marks it as active
   */
  public activateCode: RequestHandler = async (req: Request, res: Response) => {
    const { code, consultationId } = req.params;
    const { ignoreAccessWindow = false } = req.body || {};
    logger.debug(`Activating code: ${code} for consultation: ${consultationId}`);
    const serviceResponse = await codeService.activateCode(code, consultationId, ignoreAccessWindow);
    return handleServiceResponse(serviceResponse, res);
  };

  public activateCodeForCase: RequestHandler = async (req: Request, res: Response) => {
    const { code, caseId } = req.params;
    logger.debug(`Activating code: ${code} for patient case: ${caseId}`);
    const serviceResponse = await codeService.activateCodeForPatientCase(code, caseId);
    return handleServiceResponse(serviceResponse, res);
  };
  /**
   * Deactivate a form access code
   * @route PUT /form-access-code/:code/deactivate
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse confirming deactivation
   * @description Deactivates a code, preventing further use for form access
   */
  public deactivateCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.deactivateCode(code);
    return handleServiceResponse(serviceResponse, res);
  };

  public renewCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.renewCode(code);
    return handleServiceResponse(serviceResponse, res);
  };

  public setCodeActivationStart: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const { activatedOn } = req.body as { activatedOn: string | Date };
    const serviceResponse = await codeService.setCodeActivationStart(code, new Date(activatedOn));
    return handleServiceResponse(serviceResponse, res);
  };

  public updateCodeValidity: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const { activatedOn, expiresOn } = req.body as { activatedOn: string | Date; expiresOn: string | Date };
    const serviceResponse = await codeService.updateCodeValidity(
      code,
      new Date(activatedOn),
      new Date(expiresOn)
    );
    return handleServiceResponse(serviceResponse, res);
  };

  public resetConsultationFormsByCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.resetConsultationFormsByCode(code);
    return handleServiceResponse(serviceResponse, res);
  };
  /**
   * Generate new form access codes
   * @route POST /form-access-code/generate/:numberOfCodes
   * @param {Request} req - Express request with numberOfCodes in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with generated codes
   * @description Generates specified number of new unique access codes
   */
  public addCodes: RequestHandler = async (req: Request, res: Response) => {
    const { numberOfCodes, consultationDate } = req.body as { numberOfCodes: number, consultationDate?: string };
    const serviceResponse = await codeService.addCodes(
      numberOfCodes,
      consultationDate ? new Date(consultationDate) : undefined
    );
    return handleServiceResponse(serviceResponse, res);
  };
  /**
   * Delete a form access code
   * @route DELETE /form-access-code/:code
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse confirming deletion
   * @description Permanently removes a form access code
   */
  public deleteCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.deleteCode(code);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Get code by database ID
   * @route GET /form-access-code/id/:id
   * @param {Request} req - Express request with code ID in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with code details or 404
   * @description Retrieves a code by its MongoDB ObjectId
   */
  public getCodeById: RequestHandler = async (req: Request, res: Response) => {
    const { id } = req.params;
    const serviceResponse = await codeService.getCodeById(id);
    return handleServiceResponse(serviceResponse, res);
  };
  /**
   * Get code by code string
   * @route GET /form-access-code/:code
   * @param {Request} req - Express request with code string in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with code details or 404
   * @description Retrieves a code by its unique code string
   */
  public getCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.getCode(code);
    return handleServiceResponse(serviceResponse, res);
  };

  public getActiveCodeForCase: RequestHandler = async (req: Request, res: Response) => {
    const { caseId } = req.params;
    const serviceResponse = await codeService.getActiveCodeForPatientCase(caseId);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Get all form access codes
   * @route GET /form-access-code/all
   * @param {Request} req - Express request object
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with array of all codes with populated consultations
   * @description Retrieves all codes in the system including their consultation associations
   */
  public findAllCodes: RequestHandler = async (req: Request, res: Response) => {
    const serviceResponse = await codeService.getAllCodes();
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Get all available (unused) form access codes
   * @route GET /form-access-code/available
   * @param {Request} req - Express request object
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with array of available codes
   * @description Retrieves codes that have not been activated yet
   */
  async getAllAvailableCodes(req: Request, res: Response): Promise<Response> {
    const serviceResponse = await codeService.getAllAvailableCodes();
    return handleServiceResponse(serviceResponse, res);
  }

  /**
   * Validate a form access code
   * @route GET /form-access-code/validate/:code
   * @param {Request} req - Express request with code string in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse indicating if code is valid and active
   * @description Checks if a code exists, is active, and can be used for form access
   */
  async validateCode(req: Request, res: Response): Promise<Response> {
    const { code } = req.params;
    const serviceResponse = await codeService.validateCode(code);
    return handleServiceResponse(serviceResponse, res);
  }

  /**
   * Get consultation availability details for a form access code
   * @route GET /form-access-code/availability/:code
   * @param {Request} req - Express request with code string in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with availability details
   * @description Provides non-sensitive availability info for patient flow messaging
   */
  async getCodeAvailability(req: Request, res: Response): Promise<Response> {
    const { code } = req.params;
    const serviceResponse = await codeService.getCodeAvailability(code);
    return handleServiceResponse(serviceResponse, res);
  }

  /**
   * Archive a form access code
   * @route PUT /form-access-code/:code/archive
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with archived code
   * @description Archives a code instead of deleting it. Archived codes can be restored later.
   */
  public archiveCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const userId = req.session?.userId; // Get user ID from session if available
    const serviceResponse = await codeService.archiveCode(code, userId);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Restore an archived form access code
   * @route PUT /form-access-code/:code/restore
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with restored code
   * @description Restores an archived code, making it usable again
   */
  public restoreCode: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.restoreCode(code);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Get access logs for a code
   * @route GET /form-access-code/:code/access-logs
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with array of access logs
   * @description Retrieves all access logs for a specific code
   */
  public getCodeAccessLogs: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.getCodeAccessLogs(code);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Get access statistics for a code
   * @route GET /form-access-code/:code/statistics
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with access statistics
   * @description Retrieves usage statistics for a specific code
   */
  public getCodeAccessStatistics: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.getCodeAccessStatistics(code);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Get case-level codes expiring soon
   * @route GET /form-access-code/expiring
   * @param {Request} req - Express request with optional months query param
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with array of expiring codes
   * @description Retrieves case-level codes expiring within the specified months (default 6)
   */
  public getExpiringCaseCodes: RequestHandler = async (req: Request, res: Response) => {
    const months = req.query.months ? Number.parseInt(req.query.months as string, 10) : 6;
    const serviceResponse = await codeService.getExpiringCaseCodes(months);
    return handleServiceResponse(serviceResponse, res);
  };

  /**
   * Extend the expiration of a case-level code
   * @route PUT /form-access-code/:code/extend
   * @param {Request} req - Express request with code in params
   * @param {Response} res - Express response object
   * @returns {Promise<Response>} ServiceResponse with updated code
   * @description Extends the expiration date of a case-level code using the configured validity period
   */
  public extendCaseCodeExpiration: RequestHandler = async (req: Request, res: Response) => {
    const { code } = req.params;
    const serviceResponse = await codeService.extendCaseCodeExpiration(code);
    return handleServiceResponse(serviceResponse, res);
  };
}

export const codeController = new CodeController();
