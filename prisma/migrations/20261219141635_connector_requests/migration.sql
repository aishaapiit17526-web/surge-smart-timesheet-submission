/*
  Warnings:

  - A unique constraint covering the columns `[projectId,connector]` on the table `ConnectorRequest` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `target` to the `ConnectorRequest` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "ConnectorRequest_status_idx";

-- AlterTable
ALTER TABLE "ConnectorRequest" ADD COLUMN     "target" TEXT NOT NULL,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "ConnectorRequest_projectId_connector_idx" ON "ConnectorRequest"("projectId", "connector");

-- CreateIndex
CREATE INDEX "ConnectorRequest_status_createdAt_idx" ON "ConnectorRequest"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectorRequest_one_pending_per_connector" ON "ConnectorRequest"("projectId", "connector") WHERE (status = 'PENDING');
