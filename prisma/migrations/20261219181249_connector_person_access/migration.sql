-- CreateTable
CREATE TABLE "ConnectorAccess" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "connector" "ConnectorType" NOT NULL,
    "grantedById" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectorAccess_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConnectorAccess_employeeId_connector_idx" ON "ConnectorAccess"("employeeId", "connector");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectorAccess_projectId_employeeId_connector_key" ON "ConnectorAccess"("projectId", "employeeId", "connector");

-- AddForeignKey
ALTER TABLE "ConnectorAccess" ADD CONSTRAINT "ConnectorAccess_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectorAccess" ADD CONSTRAINT "ConnectorAccess_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectorAccess" ADD CONSTRAINT "ConnectorAccess_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
