-- CreateEnum
CREATE TYPE "TimesheetReviewKind" AS ENUM ('PROJECT', 'INTERNAL', 'FINAL', 'EXCEPTION');

-- CreateEnum
CREATE TYPE "TimesheetReviewStatus" AS ENUM ('WAITING', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "TimesheetReviewerRole" AS ENUM ('PROJECT_MANAGER', 'DEPARTMENT_HEAD', 'SENIOR_REVIEWER', 'HR');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CalendarNotificationType" ADD VALUE 'TIMESHEET_SUBMITTED';
ALTER TYPE "CalendarNotificationType" ADD VALUE 'TIMESHEET_REVIEW_ASSIGNED';
ALTER TYPE "CalendarNotificationType" ADD VALUE 'TIMESHEET_CHANGES_REQUESTED';
ALTER TYPE "CalendarNotificationType" ADD VALUE 'TIMESHEET_RESUBMITTED';
ALTER TYPE "CalendarNotificationType" ADD VALUE 'TIMESHEET_APPROVED';

-- AlterTable
ALTER TABLE "Timesheet" ADD COLUMN     "submissionVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "CalendarNotification" ADD COLUMN     "linkPath" VARCHAR(300);

-- CreateTable
CREATE TABLE "TimesheetReview" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "kind" "TimesheetReviewKind" NOT NULL,
    "scopeKey" VARCHAR(80) NOT NULL,
    "projectId" TEXT,
    "reviewerId" TEXT,
    "reviewerRole" "TimesheetReviewerRole" NOT NULL,
    "note" VARCHAR(300),
    "issue" VARCHAR(300),
    "status" "TimesheetReviewStatus" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "activatedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" VARCHAR(2000),
    "approvedFingerprint" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimesheetReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetEntryReturn" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "entryId" TEXT,
    "reason" VARCHAR(2000) NOT NULL,
    "previous" JSONB NOT NULL,
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correctedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "TimesheetEntryReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetSeniorReviewer" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimesheetSeniorReviewer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TimesheetReview_reviewerId_status_idx" ON "TimesheetReview"("reviewerId", "status");

-- CreateIndex
CREATE INDEX "TimesheetReview_status_reviewerRole_idx" ON "TimesheetReview"("status", "reviewerRole");

-- CreateIndex
CREATE UNIQUE INDEX "TimesheetReview_timesheetId_scopeKey_key" ON "TimesheetReview"("timesheetId", "scopeKey");

-- CreateIndex
CREATE INDEX "TimesheetEntryReturn_timesheetId_resolvedAt_idx" ON "TimesheetEntryReturn"("timesheetId", "resolvedAt");

-- CreateIndex
CREATE INDEX "TimesheetEntryReturn_entryId_idx" ON "TimesheetEntryReturn"("entryId");

-- CreateIndex
CREATE UNIQUE INDEX "TimesheetSeniorReviewer_departmentId_key" ON "TimesheetSeniorReviewer"("departmentId");

-- AddForeignKey
ALTER TABLE "TimesheetReview" ADD CONSTRAINT "TimesheetReview_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetReview" ADD CONSTRAINT "TimesheetReview_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetReview" ADD CONSTRAINT "TimesheetReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetReview" ADD CONSTRAINT "TimesheetReview_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntryReturn" ADD CONSTRAINT "TimesheetEntryReturn_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "TimesheetReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntryReturn" ADD CONSTRAINT "TimesheetEntryReturn_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntryReturn" ADD CONSTRAINT "TimesheetEntryReturn_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "TimesheetEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntryReturn" ADD CONSTRAINT "TimesheetEntryReturn_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetSeniorReviewer" ADD CONSTRAINT "TimesheetSeniorReviewer_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetSeniorReviewer" ADD CONSTRAINT "TimesheetSeniorReviewer_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetSeniorReviewer" ADD CONSTRAINT "TimesheetSeniorReviewer_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
