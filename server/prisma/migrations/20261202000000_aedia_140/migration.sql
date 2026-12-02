BEGIN;

CREATE TYPE "UserRole" AS ENUM ('PATIENT', 'FAMILY', 'CAREGIVER', 'PROFESSIONAL', 'ADMIN');

CREATE TYPE "LinkStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED');

CREATE TABLE "User" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "birthDate" TIMESTAMP(3) NOT NULL,
  "avatar" TEXT,
  "emailVerifiedAt" TIMESTAMP(3),
  "privacyAcceptedAt" TIMESTAMP(3) NOT NULL,
  "privacyVersion" TEXT NOT NULL,
  "verifyHash" TEXT,
  "verifyExpires" TIMESTAMP(3),
  "verifyAttempts" INTEGER NOT NULL DEFAULT 0,
  "verifySentAt" TIMESTAMP(3),
  "isTest" BOOLEAN NOT NULL DEFAULT false,
  "authVersion" INTEGER NOT NULL DEFAULT 0,
  "resetHash" TEXT,
  "resetExpires" TIMESTAMP(3),
  "resetAttempts" INTEGER NOT NULL DEFAULT 0,
  "resetSentAt" TIMESTAMP(3),
  "email" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "settings" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PatientLink" (
  "id" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "supporterId" TEXT NOT NULL,
  "status" "LinkStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt" TIMESTAMP(3),
  CONSTRAINT "PatientLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProgressEntry" (
  "id" TEXT NOT NULL,
  "sequence" BIGSERIAL NOT NULL,
  "clientId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "activityName" TEXT NOT NULL,
  "categoryId" TEXT NOT NULL,
  "categoryName" TEXT NOT NULL,
  "level" INTEGER NOT NULL,
  "modality" TEXT NOT NULL,
  "durationSeconds" INTEGER NOT NULL DEFAULT 0,
  "correctCount" INTEGER NOT NULL DEFAULT 0,
  "errorCount" INTEGER NOT NULL DEFAULT 0,
  "domain" TEXT NOT NULL,
  "completed" BOOLEAN NOT NULL DEFAULT false,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProgressEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Notification" (
  "id" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "activityName" TEXT,
  "absenceDays" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "readAt" TIMESTAMP(3),
  "pushAttempts" INTEGER NOT NULL DEFAULT 0,
  "pushSentAt" TIMESTAMP(3),
  "nextPushAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PushToken" (
  "id" TEXT NOT NULL,
  "expoPushToken" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PushToken_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Recommendation" (
  "id" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "professionalId" TEXT NOT NULL,
  "domain" TEXT NOT NULL,
  "level" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PatientStats" (
  "patientId" TEXT NOT NULL,
  "durationSeconds" BIGINT NOT NULL DEFAULT 0,
  "completed" INTEGER NOT NULL DEFAULT 0,
  "interrupted" INTEGER NOT NULL DEFAULT 0,
  "correct" INTEGER NOT NULL DEFAULT 0,
  "errors" INTEGER NOT NULL DEFAULT 0,
  "activeDays" INTEGER NOT NULL DEFAULT 0,
  "motor" INTEGER NOT NULL DEFAULT 0,
  "cognitive" INTEGER NOT NULL DEFAULT 0,
  "sensory" INTEGER NOT NULL DEFAULT 0,
  "communication" INTEGER NOT NULL DEFAULT 0,
  "lastCompletedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PatientStats_pkey" PRIMARY KEY ("patientId")
);

CREATE TABLE "PatientPracticeDay" (
  "patientId" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  CONSTRAINT "PatientPracticeDay_pkey" PRIMARY KEY ("patientId", "day")
);

CREATE TABLE "ProfessionalVerification" (
  "userId" TEXT NOT NULL,
  "profession" TEXT NOT NULL,
  "council" TEXT NOT NULL,
  "registrationNumber" TEXT NOT NULL,
  "registrationRegion" TEXT NOT NULL,
  "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
  "verifiedAt" TIMESTAMP(3),
  "verifiedBy" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProfessionalVerification_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "Session" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_email_key" ON "User" ("email");

CREATE UNIQUE INDEX "PatientLink_patientId_supporterId_key" ON "PatientLink" ("patientId", "supporterId");

CREATE INDEX "PatientLink_patientId_status_idx" ON "PatientLink" ("patientId", "status");

CREATE INDEX "PatientLink_supporterId_status_idx" ON "PatientLink" ("supporterId", "status");

CREATE UNIQUE INDEX "ProgressEntry_sequence_key" ON "ProgressEntry" ("sequence");

CREATE UNIQUE INDEX "ProgressEntry_patientId_clientId_key" ON "ProgressEntry" ("patientId", "clientId");

CREATE INDEX "ProgressEntry_patientId_sequence_idx" ON "ProgressEntry" ("patientId", "sequence");

CREATE INDEX "ProgressEntry_patientId_recordedAt_idx" ON "ProgressEntry" ("patientId", "recordedAt");

CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification" ("dedupeKey");

CREATE INDEX "Notification_createdAt_idx" ON "Notification" ("createdAt");

CREATE INDEX "Notification_pushSentAt_nextPushAt_idx" ON "Notification" ("pushSentAt", "nextPushAt");

CREATE INDEX "Notification_recipientId_createdAt_idx" ON "Notification" ("recipientId", "createdAt");

CREATE INDEX "Notification_patientId_type_createdAt_idx" ON "Notification" ("patientId", "type", "createdAt");

CREATE UNIQUE INDEX "PushToken_expoPushToken_key" ON "PushToken" ("expoPushToken");

CREATE INDEX "PushToken_sessionId_idx" ON "PushToken" ("sessionId");

CREATE INDEX "Recommendation_patientId_createdAt_idx" ON "Recommendation" ("patientId", "createdAt");

CREATE INDEX "Recommendation_professionalId_createdAt_idx" ON "Recommendation" ("professionalId", "createdAt");

CREATE INDEX "PatientStats_lastCompletedAt_idx" ON "PatientStats" ("lastCompletedAt");

CREATE INDEX "ProfessionalVerification_status_idx" ON "ProfessionalVerification" ("status");

CREATE INDEX "ProfessionalVerification_council_registrationRegion_registr_idx" ON "ProfessionalVerification" ("council", "registrationRegion", "registrationNumber");

CREATE INDEX "Session_userId_idx" ON "Session" ("userId");

CREATE INDEX "Session_expiresAt_idx" ON "Session" ("expiresAt");

ALTER TABLE "PatientLink" ADD CONSTRAINT "PatientLink_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PatientLink" ADD CONSTRAINT "PatientLink_supporterId_fkey" FOREIGN KEY ("supporterId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProgressEntry" ADD CONSTRAINT "ProgressEntry_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PushToken" ADD CONSTRAINT "PushToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PatientStats" ADD CONSTRAINT "PatientStats_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PatientPracticeDay" ADD CONSTRAINT "PatientPracticeDay_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfessionalVerification" ADD CONSTRAINT "ProfessionalVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfessionalVerification" ADD CONSTRAINT "ProfessionalVerification_verifiedBy_fkey" FOREIGN KEY ("verifiedBy") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "ProfessionalVerification_approved_registration_key" ON "ProfessionalVerification" ("council", "registrationRegion", "registrationNumber") WHERE "status" = 'APPROVED';

ALTER TABLE "PatientLink" ADD CONSTRAINT "PatientLink_no_self" CHECK ("patientId" <> "supporterId");

ALTER TABLE "ProgressEntry" ADD CONSTRAINT "ProgressEntry_nonnegative" CHECK ("durationSeconds" >= 0 AND "correctCount" >= 0 AND "errorCount" >= 0 AND "level" BETWEEN 1 AND 3);

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_type_shape" CHECK (("type" = 'COMPLETED' AND "activityName" IS NOT NULL AND "absenceDays" IS NULL) OR ("type" = 'ABSENCE' AND "absenceDays" IS NOT NULL AND "absenceDays" BETWEEN 1 AND 3 AND "activityName" IS NULL));

COMMIT;
