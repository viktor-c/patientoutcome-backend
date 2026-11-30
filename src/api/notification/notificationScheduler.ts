import cron from "node-cron";
import { logger } from "@/common/utils/logger";
import {
  notificationService,
  type NotificationDeliveryStats,
  type NotificationSchedulerRunSummary,
} from "@/api/notification/notificationService";

let windowOpenJob: ReturnType<typeof cron.schedule> | null = null;

interface PatientNotificationTargets {
  patientEmail: string | null;
  caseAccessTokens: string[];
  unsubscribeToken: string | null;
}

function emptyDeliveryStats(): NotificationDeliveryStats {
  return { attempted: 0, succeeded: 0, failed: 0 };
}

function createRunSummary(jobName: string): NotificationSchedulerRunSummary {
  const startedAt = new Date();

  return {
    jobName,
    schedule: "0 8 * * *",
    startedAt,
    finishedAt: startedAt,
    consultationsFound: 0,
    consultationsWithTargets: 0,
    consultationsMarkedNotified: 0,
    consultationsSkipped: 0,
    processingFailures: 0,
    emailTargetsRequested: 0,
    pushTargetsRequested: 0,
    email: emptyDeliveryStats(),
    push: emptyDeliveryStats(),
    failureDetails: [],
  };
}

function addDeliveryStats(target: NotificationDeliveryStats, source: NotificationDeliveryStats): void {
  target.attempted += source.attempted;
  target.succeeded += source.succeeded;
  target.failed += source.failed;
}

function addFailureDetail(summary: NotificationSchedulerRunSummary, detail: string): void {
  if (summary.failureDetails.length < 25) {
    summary.failureDetails.push(detail);
  }
}

export async function resolvePatientNotificationTargets(
  consultationId: string,
  caseId: string,
): Promise<PatientNotificationTargets> {
  const [{ PatientCaseModel }, { codeModel }] = await Promise.all([
    import("@/api/case/patientCaseModel.js"),
    import("@/api/code/codeModel.js"),
  ]);

  const patientCase = await (PatientCaseModel as any).findById(caseId)
    .select("notificationContact")
    .lean() as {
      notificationContact?: {
        email?: string;
        futureConsultationReminders?: boolean;
        unsubscribeToken?: string;
        unsubscribedAt?: string | Date;
      };
    } | null;

  const now = Date.now();
  const accessCodes = await (codeModel as any).find({
    archivedOn: { $exists: false },
    activatedOn: { $exists: true, $ne: null },
    $or: [
      { consultationId },
      { patientCaseId: caseId },
    ],
  })
    .select("code activatedOn validFrom validUntil expiresOn")
    .lean() as Array<{
      code?: string;
      activatedOn?: string | Date;
      validFrom?: string | Date;
      validUntil?: string | Date;
      expiresOn?: string | Date;
    }>;

  const caseAccessTokens = [...new Set(accessCodes
    .filter((candidate) => {
      if (!candidate.code) return false;

      const activeFrom = candidate.activatedOn ?? candidate.validFrom;
      if (activeFrom && new Date(activeFrom).getTime() > now) {
        return false;
      }

      const activeUntil = candidate.expiresOn ?? candidate.validUntil;
      if (activeUntil && new Date(activeUntil).getTime() < now) {
        return false;
      }

      return true;
    })
    .map((candidate) => candidate.code as string))];

  return {
    patientEmail: patientCase?.notificationContact?.email
      && patientCase.notificationContact.futureConsultationReminders
      && !patientCase.notificationContact.unsubscribedAt
      ? patientCase.notificationContact.email
      : null,
    caseAccessTokens,
    unsubscribeToken: patientCase?.notificationContact?.unsubscribeToken ?? null,
  };
}

export async function runConsultationDayReminderJob(referenceNow: Date = new Date()): Promise<void> {
  const summary = createRunSummary("daily notification plan");
  logger.info("notificationScheduler: running daily notification plan");

  try {
    const { consultationModel } = await import("@/api/consultation/consultationModel.js");
    const startOfDay = new Date(referenceNow.getFullYear(), referenceNow.getMonth(), referenceNow.getDate(), 0, 0, 0);
    const endOfDay = new Date(referenceNow.getFullYear(), referenceNow.getMonth(), referenceNow.getDate(), 23, 59, 59);

    const consultations = await (consultationModel as any).find({
      deletedAt: { $exists: false },
      $or: [
        {
          dateAndTime: { $gte: startOfDay, $lte: endOfDay },
          "notificationTracking.consultationDayNotifiedAt": { $exists: false },
        },
        {
          consultationAccessActiveFrom: { $gte: startOfDay, $lte: endOfDay },
          "notificationTracking.windowOpenNotifiedAt": { $exists: false },
        },
      ],
    }).lean() as any[];
    summary.consultationsFound = consultations.length;

    const emailGroups = new Map<string, {
      patientEmail: string;
      caseAccessTokens: Set<string>;
      unsubscribeToken: string | null;
      planItems: Array<{
        consultationId: string;
        caseId: string;
        dateAndTime?: Date;
        windowClosesAt?: Date;
        kind: "window_opened" | "consultation_today";
        accessToken?: string | null;
      }>;
    }>();

    for (const consultation of consultations) {
      try {
        const consultationId = consultation._id?.toString() ?? "unknown";
        const caseId = consultation.patientCaseId?.toString() ?? "";
        if (!caseId) {
          summary.consultationsSkipped += 1;
          addFailureDetail(summary, `Skipped consultation ${consultationId}: missing case ID`);
          continue;
        }

        const targets = await resolvePatientNotificationTargets(consultationId, caseId);
        if (!targets.patientEmail && targets.caseAccessTokens.length === 0) {
          summary.consultationsSkipped += 1;
          addFailureDetail(summary, `Skipped consultation ${consultationId}: no email or active access codes`);
          continue;
        }

        summary.consultationsWithTargets += 1;
        const dateAndTime = consultation.dateAndTime ? new Date(consultation.dateAndTime) : undefined;
        const isConsultationToday = !!dateAndTime
          && dateAndTime.getTime() >= startOfDay.getTime()
          && dateAndTime.getTime() <= endOfDay.getTime();
        const activeFrom = consultation.consultationAccessActiveFrom
          ? new Date(consultation.consultationAccessActiveFrom)
          : undefined;
        const isWindowOpeningToday = !!activeFrom
          && activeFrom.getTime() >= startOfDay.getTime()
          && activeFrom.getTime() <= endOfDay.getTime();

        if (targets.patientEmail) {
          const key = targets.patientEmail.trim().toLowerCase();
          let group = emailGroups.get(key);
          if (!group) {
            group = {
              patientEmail: targets.patientEmail,
              caseAccessTokens: new Set(),
              unsubscribeToken: targets.unsubscribeToken,
              planItems: [],
            };
            emailGroups.set(key, group);
          }
          targets.caseAccessTokens.forEach((token) => group.caseAccessTokens.add(token));
          group.planItems.push({
            consultationId,
            caseId,
            dateAndTime,
            windowClosesAt: consultation.consultationAccessActiveUntil
              ? new Date(consultation.consultationAccessActiveUntil)
              : undefined,
            kind: isConsultationToday ? "consultation_today" : "window_opened",
            accessToken: targets.caseAccessTokens[0] ?? null,
          });
        }

        for (const caseAccessToken of targets.caseAccessTokens) {
          if (!targets.patientEmail) {
            summary.pushTargetsRequested += 1;
            const result = await notificationService.notifyPatient({
              type: "consultation_daily_plan",
              consultationId,
              caseId,
              planItems: [{
                consultationId,
                caseId,
                dateAndTime,
                kind: isConsultationToday ? "consultation_today" : "window_opened",
                accessToken: caseAccessToken,
              }],
            }, null, caseAccessToken, ["push"]);
            addDeliveryStats(summary.push, result.push);
          }
        }

        const trackingSet: Record<string, Date> = {};
        if (isConsultationToday) trackingSet["notificationTracking.consultationDayNotifiedAt"] = new Date();
        if (isWindowOpeningToday) trackingSet["notificationTracking.windowOpenNotifiedAt"] = new Date();
        if (Object.keys(trackingSet).length > 0) {
          await (consultationModel as any).updateOne({ _id: consultation._id }, { $set: trackingSet });
          summary.consultationsMarkedNotified += 1;
        }
      } catch (err) {
        summary.processingFailures += 1;
        addFailureDetail(
          summary,
          `Failed consultation ${consultation._id?.toString?.() ?? "unknown"}: ${err instanceof Error ? err.message : String(err)}`,
        );
        logger.error({ err, consultationId: consultation._id }, "notificationScheduler: daily plan error");
      }
    }

    for (const group of emailGroups.values()) {
      const firstItem = group.planItems[0];
      summary.emailTargetsRequested += 1;
      const event = {
        type: "consultation_daily_plan" as const,
        consultationId: firstItem.consultationId,
        caseId: firstItem.caseId,
        planItems: group.planItems,
      };
      const result = await notificationService.notifyPatient(
        event,
        group.patientEmail,
        [...group.caseAccessTokens][0] ?? null,
        ["email"],
        group.unsubscribeToken,
      );
      addDeliveryStats(summary.email, result.email);

      for (const caseAccessToken of group.caseAccessTokens) {
        summary.pushTargetsRequested += 1;
        const pushResult = await notificationService.notifyPatient(event, null, caseAccessToken, ["push"]);
        addDeliveryStats(summary.push, pushResult.push);
      }
    }
  } catch (error) {
    summary.processingFailures += 1;
    addFailureDetail(summary, `Job failure: ${error instanceof Error ? error.message : String(error)}`);
    logger.error({ error }, "notificationScheduler: daily plan job failed");
  } finally {
    summary.finishedAt = new Date();
    await notificationService.sendSchedulerRunSummary(summary);
  }
}

export function initializeNotificationScheduler(): void {
  if (windowOpenJob) {
    logger.warn("notificationScheduler: already initialized, skipping");
    return;
  }

  windowOpenJob = cron.schedule("0 8 * * *", async () => {
    await runConsultationDayReminderJob();
  });

  logger.info("notificationScheduler: initialized with one daily plan job (08:00 daily)");
}

export function shutdownNotificationScheduler(): void {
  windowOpenJob?.stop();
  windowOpenJob = null;
  logger.info("notificationScheduler: shut down");
}
