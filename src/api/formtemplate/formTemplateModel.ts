import { zId } from "@zodyac/zod-mongoose";
import { zodSchema } from "@zodyac/zod-mongoose";
import mongoose from "mongoose";
import { z } from "zod";

// Extend zod with OpenAPI support

// Legacy types - kept for backward compatibility during migration
export interface Questionnaire {
  [key: string]: number | string | null;
}

export interface CustomFormData {
  [key: string]: Questionnaire;
}

// Define the Questionnaire schema - legacy
export const QuestionnaireSchema = z.record(z.string(), z.union([z.number(), z.string()]).nullable());

// Define the CustomFormData schema - legacy
export const CustomFormDataSchema = z.record(z.string(), QuestionnaireSchema);

/**
 * Represents a single question answer
 */
export const QuestionAnswerSchema = z.record(
  z.string(),
  z.union([z.string(), z.number()]).nullable()
);

export interface QuestionAnswer {
  [key: string]: string | number | null;
}

/**
 * Represents form data with questions grouped by sections
 */
export const FormQuestionsSchema = z.record(z.string(), QuestionAnswerSchema);

/**
 * Represents form data with questions grouped by sections.
 * Each section maps question keys to answers (string | number | null).
 */
export interface FormQuestions {
  [sectionKey: string]: QuestionAnswer;
}

/**
 * Represents a subscale score (e.g., Walking & Standing, Pain, Social Interaction)
 */
export const SubscaleScoreSchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  rawScore: z.number(),
  normalizedScore: z.number().optional(),
  maxScore: z.number().optional(),
  minScore: z.number().optional(),
  answeredQuestions: z.number().optional(),
  totalQuestions: z.number().optional(),
  completionPercentage: z.number().optional(),
  isComplete: z.boolean(),
});

export interface SubscaleScore {
  name: string;
  description?: string | null;
  rawScore: number;
  normalizedScore?: number;
  maxScore?: number;
  minScore?: number;
  answeredQuestions?: number;
  totalQuestions?: number;
  completionPercentage?: number;
  isComplete: boolean;
}

export const FormAnswerCommentSchema = z.object({
  questionKey: z.string().nullable().optional(),
  questionLabel: z.string().nullable().optional(),
  content: z.string().min(1),
  createdAt: z.coerce.date(),
  createdByUserId: z.string().nullable().optional(),
  createdByUsername: z.string().nullable().optional(),
  source: z.enum(["patient", "staff"]),
});

export interface FormAnswerComment {
  questionKey?: string | null;
  questionLabel?: string | null;
  content: string;
  createdAt: Date;
  createdByUserId?: string | null;
  createdByUsername?: string | null;
  source: "patient" | "staff";
}

/**
 * patientFormData:
 *  - this is a standard interface and describes how the form data looks like for a specific form.
 *  - the frontend renderer fills out this object when the backend sends a null.
 *  - this has the advantage of having a single source of truth. Each form has different subscales,
 *    so the management is secured by the plugins on the frontend.
 */
export const FormTimingEventSchema = z.object({
  openedAt: z.coerce.date().nullable().optional(),
  answeredAt: z.coerce.date().nullable().optional(),
  savedAt: z.coerce.date().nullable().optional(),
  activeDurationMs: z.number().nonnegative().int().optional(),
}).passthrough();

export const FormTimingDataSchema = z.object({
  introduction: FormTimingEventSchema.optional(),
  questions: z.record(z.string(), FormTimingEventSchema).optional(),
  form: FormTimingEventSchema.optional(),
  activeDurationMs: z.number().nonnegative().int().optional(),
  startedAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
}).passthrough();

export const PatientFormDataSchema = z.object({
  rawFormData: FormQuestionsSchema,
  subscales: z.record(z.string(), SubscaleScoreSchema.nullable()).optional(),
  totalScore: SubscaleScoreSchema.nullable().optional(),
  fillStatus: z.enum(["draft", "incomplete", "complete"]),
  completedAt: z.coerce.date().nullable(),
  beginFill: z.coerce.date().nullable(),
  comments: z.array(FormAnswerCommentSchema).optional(),
  formFillTimeData: FormTimingDataSchema.optional(),
  timeTracking: FormTimingDataSchema.optional(),
});

export interface FormTimingEvent {
  openedAt?: Date | string | null;
  answeredAt?: Date | string | null;
  savedAt?: Date | string | null;
  activeDurationMs?: number | null;
}

export interface FormTimingData {
  introduction?: FormTimingEvent;
  questions?: Record<string, FormTimingEvent>;
  form?: FormTimingEvent;
  activeDurationMs?: number | null;
  startedAt?: Date | string | null;
  completedAt?: Date | string | null;
}

export interface PatientFormData {
  rawFormData: FormQuestions;
  subscales?: {
    [key: string]: SubscaleScore | null;
  };
  totalScore?: SubscaleScore | null;
  fillStatus: "draft" | "incomplete" | "complete";
  completedAt: Date | null;
  beginFill: Date | null;
  comments?: FormAnswerComment[];
  formFillTimeData?: FormTimingData;
  timeTracking?: FormTimingData;
}

// Access level enum - determines who can fill out the form
export enum FormAccessLevel {
  PATIENT = "patient", // Patient-reported outcome measure (PROM)
  AUTHENTICATED = "authenticated", // Clinician-reported (doctor/nurse/student)
  INACTIVE = "inactive", // Form exists but cannot be filled out
}

// Define the FormTemplate schema - simplified to only metadata
// Supports frontend-provided ObjectIds for consistent cross-system form identification
export const FormTemplate = z
  .object({
    _id: z.union([zId(), z.string()]).optional(), // Allow frontend to provide ObjectId as string
    title: z.string().min(1, "Title is required"),
    description: z.string(),
    accessLevel: z.nativeEnum(FormAccessLevel), // Who can fill out this form
  })
  .strict();

// infer typescript type from zod schema
export type FormTemplate = z.infer<typeof FormTemplate>;

// Create Mongoose schema manually (zodSchema doesn't support nativeEnum)
const FormTemplateSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    accessLevel: {
      type: String,
      enum: Object.values(FormAccessLevel),
      default: FormAccessLevel.PATIENT,
      required: true,
    },
  },
  {
    timestamps: false,
    collection: "formtemplates",
  },
);

export const FormTemplateModel = mongoose.model("FormTemplate", FormTemplateSchema, "formtemplates");

//*************
// response schema validation only for a list of form templates
//  */
export const FormTemplateListSchema = z.array(
  FormTemplate.pick({
    _id: true,
    title: true,
    description: true,
    accessLevel: true,
  }).strict(),
);

// ****************************************************
// Response validation
export const FormTemplateArray = z.array(FormTemplate);

// API response schema (for OpenAPI generation) - converts zId to string
export const FormTemplateApiSchema = z.object({
  _id: z.string().optional(),
  title: z.string(),
  description: z.string(),
  accessLevel: z.nativeEnum(FormAccessLevel).optional(),
});

// ****************************************************
// Input validation

// input validation for GET /formtemplate/{templateId}
export const GetFormTemplateSchema = z.object({
  params: z.object({
    templateId: z.string(),
  }),
});

// Input validation for GET /formtemplate (with query params)
// Note: This schema validates req.query directly (not wrapped in { query: ... })
export const GetFormTemplatesQuerySchema = z.object({
  id: z.union([z.string(), z.array(z.string())]).optional(), // Single ID or array of IDs
  ids: z.array(z.string()).optional(), // Alternative: array of IDs
  departmentId: z.string().optional(), // Filter by department
});

// input validation for POST /formtemplate
// Allows frontend to provide _id as string (will be converted to ObjectId)
export const CreateFormTemplateSchema = z.object({
  body: z.object({
    _id: z
      .string()
      .refine((val) => {
        // Use MongoDB's isValidObjectId to validate format
        const mongoose = require("mongoose");
        return mongoose.isValidObjectId(val);
      }, "Invalid ObjectId format")
      .optional(),
    title: z.string().min(1, "Title is required"),
    description: z.string(),
    accessLevel: z.nativeEnum(FormAccessLevel).optional(),
  }).strict(),
});
