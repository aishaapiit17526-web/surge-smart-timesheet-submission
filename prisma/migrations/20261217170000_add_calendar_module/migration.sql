-- CreateEnum
CREATE TYPE "CommitmentCategory" AS ENUM ('COMPANY', 'DEPARTMENT', 'PROJECT', 'PERSONAL');

-- CreateEnum
CREATE TYPE "CommitmentStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ParticipantStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "ReminderScope" AS ENUM ('SHARED', 'INDIVIDUAL');

-- CreateEnum
CREATE TYPE "ReminderOccurrenceStatus" AS ENUM ('SCHEDULED', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CalendarNotificationType" AS ENUM ('ASSIGNED', 'ACCEPTED', 'DECLINED', 'REMINDER', 'RESCHEDULED', 'UPDATED', 'CANCELLED', 'REMOVED');

-- CreateTable
CREATE TABLE "Commitment" (
    "id" TEXT NOT NULL,
    "category" "CommitmentCategory" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4000),
    "location" VARCHAR(300),
    "meetingUrl" VARCHAR(1000),
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "reservesWholeDay" BOOLEAN NOT NULL DEFAULT false,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "localDate" DATE NOT NULL,
    "status" "CommitmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "projectId" TEXT,
    "departmentId" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "scheduleVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Commitment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommitmentParticipant" (
    "id" TEXT NOT NULL,
    "commitmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "ParticipantStatus" NOT NULL DEFAULT 'PENDING',
    "isOrganiser" BOOLEAN NOT NULL DEFAULT false,
    "respondedAt" TIMESTAMP(3),
    "addedById" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,

    CONSTRAINT "CommitmentParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderRule" (
    "id" TEXT NOT NULL,
    "commitmentId" TEXT NOT NULL,
    "scope" "ReminderScope" NOT NULL,
    "employeeId" TEXT,
    "offsetMinutes" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReminderRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderOccurrence" (
    "id" TEXT NOT NULL,
    "commitmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "fireAt" TIMESTAMP(3) NOT NULL,
    "scheduleVersion" INTEGER NOT NULL,
    "status" "ReminderOccurrenceStatus" NOT NULL DEFAULT 'SCHEDULED',
    "deliveredAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReminderOccurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarNotification" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "type" "CalendarNotificationType" NOT NULL,
    "commitmentId" TEXT,
    "title" VARCHAR(300) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "dedupeKey" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarCompanyGrant" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "CalendarCompanyGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Commitment_startsAt_endsAt_idx" ON "Commitment"("startsAt", "endsAt");

-- CreateIndex
CREATE INDEX "Commitment_projectId_idx" ON "Commitment"("projectId");

-- CreateIndex
CREATE INDEX "Commitment_departmentId_idx" ON "Commitment"("departmentId");

-- CreateIndex
CREATE INDEX "Commitment_category_status_idx" ON "Commitment"("category", "status");

-- CreateIndex
CREATE INDEX "CommitmentParticipant_employeeId_status_idx" ON "CommitmentParticipant"("employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CommitmentParticipant_commitmentId_employeeId_key" ON "CommitmentParticipant"("commitmentId", "employeeId");

-- CreateIndex
CREATE INDEX "ReminderRule_commitmentId_scope_idx" ON "ReminderRule"("commitmentId", "scope");

-- CreateIndex
CREATE INDEX "ReminderRule_employeeId_idx" ON "ReminderRule"("employeeId");

-- CreateIndex
CREATE INDEX "ReminderOccurrence_employeeId_status_fireAt_idx" ON "ReminderOccurrence"("employeeId", "status", "fireAt");

-- CreateIndex
CREATE INDEX "ReminderOccurrence_commitmentId_status_idx" ON "ReminderOccurrence"("commitmentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarNotification_dedupeKey_key" ON "CalendarNotification"("dedupeKey");

-- CreateIndex
CREATE INDEX "CalendarNotification_recipientId_readAt_createdAt_idx" ON "CalendarNotification"("recipientId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "CalendarCompanyGrant_employeeId_revokedAt_idx" ON "CalendarCompanyGrant"("employeeId", "revokedAt");

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommitmentParticipant" ADD CONSTRAINT "CommitmentParticipant_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommitmentParticipant" ADD CONSTRAINT "CommitmentParticipant_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommitmentParticipant" ADD CONSTRAINT "CommitmentParticipant_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommitmentParticipant" ADD CONSTRAINT "CommitmentParticipant_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderRule" ADD CONSTRAINT "ReminderRule_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderRule" ADD CONSTRAINT "ReminderRule_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderRule" ADD CONSTRAINT "ReminderRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderOccurrence" ADD CONSTRAINT "ReminderOccurrence_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderOccurrence" ADD CONSTRAINT "ReminderOccurrence_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarNotification" ADD CONSTRAINT "CalendarNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarNotification" ADD CONSTRAINT "CalendarNotification_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarCompanyGrant" ADD CONSTRAINT "CalendarCompanyGrant_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarCompanyGrant" ADD CONSTRAINT "CalendarCompanyGrant_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarCompanyGrant" ADD CONSTRAINT "CalendarCompanyGrant_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

