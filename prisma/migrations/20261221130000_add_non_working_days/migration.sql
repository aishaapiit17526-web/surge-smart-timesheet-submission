-- Shared non-working days (public holidays, Poya days, company holidays).
-- Additive: a new enum and a new, empty table. No existing table changes.
-- One row per date and type; the Timesheet counts each date once.

-- CreateEnum
CREATE TYPE "NonWorkingDayType" AS ENUM ('PUBLIC', 'POYA', 'COMPANY');

-- CreateTable
CREATE TABLE "NonWorkingDay" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" "NonWorkingDayType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NonWorkingDay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NonWorkingDay_date_type_key" ON "NonWorkingDay"("date", "type");

