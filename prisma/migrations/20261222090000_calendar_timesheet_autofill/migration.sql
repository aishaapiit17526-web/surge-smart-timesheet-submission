-- Calendar auto-fill: calendar time fills in the timesheet by itself.
-- Additive only: a new enum, a new enum value, two nullable columns and a new,
-- empty table. Existing rows are unchanged (both columns stay NULL, so old
-- personal commitments stay private and old hours stay hand-entered).

-- CreateEnum
CREATE TYPE "CalendarDecision" AS ENUM ('AUTO', 'CONFIRMED', 'REMOVED', 'NOT_ATTENDED');

-- AlterEnum
ALTER TYPE "EntrySource" ADD VALUE 'CALENDAR';

-- AlterTable
ALTER TABLE "Commitment" ADD COLUMN     "countsAsWork" BOOLEAN;

-- AlterTable
ALTER TABLE "TimesheetEntry" ADD COLUMN     "calendarHours" DECIMAL(4,2);

-- CreateTable
CREATE TABLE "TimesheetCalendarItem" (
    "id" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "commitmentId" TEXT,
    "part" INTEGER NOT NULL DEFAULT 0,
    "date" DATE NOT NULL,
    "entryId" TEXT,
    "decision" "CalendarDecision" NOT NULL DEFAULT 'AUTO',
    "decidedAt" TIMESTAMP(3),
    "overlapWins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "scheduleVersion" INTEGER NOT NULL,
    "countedMinutes" INTEGER NOT NULL DEFAULT 0,
    "overlapMinutes" INTEGER NOT NULL DEFAULT 0,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimesheetCalendarItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TimesheetCalendarItem_entryId_idx" ON "TimesheetCalendarItem"("entryId");

-- CreateIndex
CREATE INDEX "TimesheetCalendarItem_commitmentId_idx" ON "TimesheetCalendarItem"("commitmentId");

-- CreateIndex
CREATE UNIQUE INDEX "TimesheetCalendarItem_timesheetId_commitmentId_part_key" ON "TimesheetCalendarItem"("timesheetId", "commitmentId", "part");

-- AddForeignKey
ALTER TABLE "TimesheetCalendarItem" ADD CONSTRAINT "TimesheetCalendarItem_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetCalendarItem" ADD CONSTRAINT "TimesheetCalendarItem_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetCalendarItem" ADD CONSTRAINT "TimesheetCalendarItem_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "TimesheetEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only a personal commitment can be marked as work or private
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_countsAsWork_personal" CHECK ("countsAsWork" IS NULL OR "category" = 'PERSONAL');
