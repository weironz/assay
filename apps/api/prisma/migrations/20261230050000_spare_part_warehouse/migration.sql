-- AlterTable
ALTER TABLE "spare_parts" ADD COLUMN "warehouseId" TEXT;

-- CreateIndex
CREATE INDEX "spare_parts_warehouseId_idx" ON "spare_parts"("warehouseId");

-- AddForeignKey
ALTER TABLE "spare_parts" ADD CONSTRAINT "spare_parts_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
