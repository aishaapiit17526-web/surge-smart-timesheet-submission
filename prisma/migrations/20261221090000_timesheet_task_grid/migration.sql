-- CreateEnum
CREATE TYPE "InternalCategory" AS ENUM ('MEETING', 'TRAINING', 'ADMIN', 'OTHER');

-- CreateEnum
CREATE TYPE "TaskSource" AS ENUM ('JIRA', 'MANUAL');

-- AlterTable
ALTER TABLE "TimesheetEntry" ADD COLUMN     "category" "InternalCategory",
ADD COLUMN     "taskId" TEXT;

-- CreateTable
CREATE TABLE "ProjectTask" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT,
    "title" TEXT NOT NULL,
    "status" TEXT,
    "source" "TaskSource" NOT NULL DEFAULT 'MANUAL',
    "assigneeId" TEXT,
    "createdById" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetEntryNote" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "hours" DECIMAL(4,2) NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimesheetEntryNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectTask_assigneeId_isActive_idx" ON "ProjectTask"("assigneeId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTask_projectId_key_key" ON "ProjectTask"("projectId", "key");

-- CreateIndex
CREATE INDEX "TimesheetEntryNote_entryId_idx" ON "TimesheetEntryNote"("entryId");

-- CreateIndex
CREATE INDEX "TimesheetEntry_taskId_idx" ON "TimesheetEntry"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "TimesheetEntry_timesheetId_date_taskId_key" ON "TimesheetEntry"("timesheetId", "date", "taskId");

-- CreateIndex
CREATE UNIQUE INDEX "TimesheetEntry_timesheetId_date_category_key" ON "TimesheetEntry"("timesheetId", "date", "category");

-- AddForeignKey
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "ProjectTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTask" ADD CONSTRAINT "ProjectTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTask" ADD CONSTRAINT "ProjectTask_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTask" ADD CONSTRAINT "ProjectTask_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntryNote" ADD CONSTRAINT "TimesheetEntryNote_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "TimesheetEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
