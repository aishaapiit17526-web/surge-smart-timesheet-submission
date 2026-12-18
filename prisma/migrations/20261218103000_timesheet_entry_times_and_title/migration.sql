-- AlterTable
ALTER TABLE "TimesheetEntry" ADD COLUMN     "endTime" VARCHAR(5),
ADD COLUMN     "startTime" VARCHAR(5),
ADD COLUMN     "title" TEXT NOT NULL DEFAULT '';
