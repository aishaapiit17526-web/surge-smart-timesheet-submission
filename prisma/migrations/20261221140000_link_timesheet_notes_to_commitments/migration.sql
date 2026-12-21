-- Timesheet notes can point at the calendar commitment their hours came from.
-- Additive only: a new enum value, two nullable columns, an index and a
-- foreign key. Existing rows are unchanged (both columns stay NULL).

-- AlterEnum
ALTER TYPE "TaskSource" ADD VALUE 'CALENDAR';

-- AlterTable
ALTER TABLE "TimesheetEntryNote" ADD COLUMN     "commitmentId" TEXT,
ADD COLUMN     "scheduleVersion" INTEGER;

-- CreateIndex
CREATE INDEX "TimesheetEntryNote_commitmentId_idx" ON "TimesheetEntryNote"("commitmentId");

-- AddForeignKey
ALTER TABLE "TimesheetEntryNote" ADD CONSTRAINT "TimesheetEntryNote_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
