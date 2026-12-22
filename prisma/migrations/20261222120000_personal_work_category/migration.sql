-- Personal work: what it was (Activity category) and, optionally, for which
-- project. Additive only: a new enum, two new enum values and three nullable
-- columns. Existing rows are unchanged (all new columns stay NULL).

-- CreateEnum
CREATE TYPE "WorkCategory" AS ENUM ('FOCUS', 'MEETING', 'LEARNING', 'RESEARCH', 'DOCUMENTATION', 'TESTING', 'OTHER');

-- AlterEnum
ALTER TYPE "InternalCategory" ADD VALUE 'RESEARCH';
ALTER TYPE "InternalCategory" ADD VALUE 'DOCUMENTATION';

-- AlterTable
ALTER TABLE "Commitment" ADD COLUMN     "workCategory" "WorkCategory",
ADD COLUMN     "workProjectId" TEXT;

-- AlterTable
ALTER TABLE "ProjectTask" ADD COLUMN     "workCategory" "WorkCategory";

-- CreateIndex
CREATE INDEX "Commitment_workProjectId_idx" ON "Commitment"("workProjectId");

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_workProjectId_fkey" FOREIGN KEY ("workProjectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only a personal commitment has an activity category and an associated project
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_work_personal" CHECK (("workCategory" IS NULL AND "workProjectId" IS NULL) OR "category" = 'PERSONAL');
