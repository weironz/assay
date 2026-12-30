-- AlterTable
ALTER TABLE "spare_parts" ADD COLUMN "bomPartNumber" TEXT;

-- CreateIndex
CREATE INDEX "spare_parts_bomPartNumber_idx" ON "spare_parts"("bomPartNumber");

-- CreateIndex
CREATE INDEX "spare_parts_partNumber_idx" ON "spare_parts"("partNumber");

-- CreateTable
CREATE TABLE "spare_part_import_batches" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "spare_part_import_batches_pkey" PRIMARY KEY ("id")
);
