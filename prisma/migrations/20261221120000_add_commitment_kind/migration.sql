-- Commitment kind (what the activity is), separate from its category.
-- Additive and non-destructive: existing commitments get the default MEETING
-- through the column default. Kinds are not inferred from titles.

-- CreateEnum
CREATE TYPE "CommitmentKind" AS ENUM ('MEETING', 'DEADLINE', 'REMINDER', 'LEAVE', 'FOCUS', 'LEARNING');

-- AlterTable
ALTER TABLE "Commitment" ADD COLUMN     "kind" "CommitmentKind" NOT NULL DEFAULT 'MEETING';
