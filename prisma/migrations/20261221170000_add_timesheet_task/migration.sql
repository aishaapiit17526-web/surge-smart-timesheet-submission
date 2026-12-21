-- Tasks a person added to a week as rows, so they stay without hours.
-- Additive only: a new, empty table. Existing tables are unchanged.

-- CreateTable
CREATE TABLE "TimesheetTask" (
    "timesheetId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimesheetTask_pkey" PRIMARY KEY ("timesheetId","taskId")
);

-- CreateIndex
CREATE INDEX "TimesheetTask_taskId_idx" ON "TimesheetTask"("taskId");

-- AddForeignKey
ALTER TABLE "TimesheetTask" ADD CONSTRAINT "TimesheetTask_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetTask" ADD CONSTRAINT "TimesheetTask_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "ProjectTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
