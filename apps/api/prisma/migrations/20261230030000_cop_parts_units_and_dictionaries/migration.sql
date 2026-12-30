-- CreateEnum
CREATE TYPE "SparePartTrackingMode" AS ENUM ('BULK', 'SERIALIZED');

-- CreateEnum
CREATE TYPE "SparePartUnitStatus" AS ENUM ('IN_STOCK', 'INSTALLED', 'FAULTY', 'RMA_OUT', 'SCRAPPED');

-- CreateSequence
CREATE SEQUENCE IF NOT EXISTS "spare_part_number_sequence" START WITH 1 INCREMENT BY 1;

-- AlterTable: spare_parts
ALTER TABLE "spare_parts"
  ADD COLUMN "partNumber" TEXT,
  ADD COLUMN "compatibleModels" TEXT,
  ADD COLUMN "trackingMode" "SparePartTrackingMode" NOT NULL DEFAULT 'BULK';

-- AlterTable: inventory_operations
ALTER TABLE "inventory_operations"
  ADD COLUMN "datacenterId" TEXT,
  ADD COLUMN "unitIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "returnedFaultySerial" TEXT,
  ADD COLUMN "rmaTicketNo" TEXT;

-- CreateTable: spare_part_units
CREATE TABLE "spare_part_units" (
  "id" TEXT NOT NULL,
  "sparePartId" TEXT NOT NULL,
  "serialNumber" TEXT NOT NULL,
  "status" "SparePartUnitStatus" NOT NULL DEFAULT 'IN_STOCK',
  "warehouseId" TEXT,
  "datacenterId" TEXT,
  "assetId" TEXT,
  "ticketId" TEXT,
  "slotLocation" TEXT,
  "purchaseDate" TIMESTAMP(3),
  "warrantyUntil" TIMESTAMP(3),
  "rmaNumber" TEXT,
  "rmaVendor" TEXT,
  "replacedBySerial" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "spare_part_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable: cop_dictionary_items
CREATE TABLE "cop_dictionary_items" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "label" TEXT,
  "parentValue" TEXT,
  "defaultTrackingMode" "SparePartTrackingMode",
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "cop_dictionary_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "spare_parts_manufacturer_model_idx" ON "spare_parts"("manufacturer", "model");
CREATE INDEX "inventory_operations_datacenterId_idx" ON "inventory_operations"("datacenterId");

CREATE UNIQUE INDEX "spare_part_units_serialNumber_key" ON "spare_part_units"("serialNumber");
CREATE INDEX "spare_part_units_sparePartId_status_idx" ON "spare_part_units"("sparePartId", "status");
CREATE INDEX "spare_part_units_warehouseId_status_idx" ON "spare_part_units"("warehouseId", "status");
CREATE INDEX "spare_part_units_assetId_idx" ON "spare_part_units"("assetId");
CREATE INDEX "spare_part_units_datacenterId_idx" ON "spare_part_units"("datacenterId");
CREATE INDEX "spare_part_units_ticketId_idx" ON "spare_part_units"("ticketId");

CREATE UNIQUE INDEX "cop_dictionary_items_kind_value_key" ON "cop_dictionary_items"("kind", "value");
CREATE INDEX "cop_dictionary_items_kind_active_sortOrder_idx" ON "cop_dictionary_items"("kind", "active", "sortOrder");

-- AddForeignKey
ALTER TABLE "inventory_operations" ADD CONSTRAINT "inventory_operations_datacenterId_fkey"
  FOREIGN KEY ("datacenterId") REFERENCES "datacenters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "spare_part_units" ADD CONSTRAINT "spare_part_units_sparePartId_fkey"
  FOREIGN KEY ("sparePartId") REFERENCES "spare_parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "spare_part_units" ADD CONSTRAINT "spare_part_units_warehouseId_fkey"
  FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "spare_part_units" ADD CONSTRAINT "spare_part_units_datacenterId_fkey"
  FOREIGN KEY ("datacenterId") REFERENCES "datacenters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "spare_part_units" ADD CONSTRAINT "spare_part_units_assetId_fkey"
  FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "spare_part_units" ADD CONSTRAINT "spare_part_units_ticketId_fkey"
  FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed preset COP dictionaries (categories, manufacturers, models aligned with NetBox & IDC spare parts)
INSERT INTO "cop_dictionary_items" ("id", "kind", "value", "label", "parentValue", "defaultTrackingMode", "sortOrder", "active")
VALUES
  -- Categories
  ('dict_cat_server', 'category', 'server', 'Server (服务器)', NULL, 'SERIALIZED', 10, true),
  ('dict_cat_switch', 'category', 'switch', 'Switch (交换机)', NULL, 'SERIALIZED', 20, true),
  ('dict_cat_firewall', 'category', 'firewall', 'Firewall (防火墙)', NULL, 'SERIALIZED', 30, true),
  ('dict_cat_hgx_board', 'category', 'hgx-board', 'HGX Board (HGX 基板)', NULL, 'SERIALIZED', 40, true),
  ('dict_cat_gpu_module', 'category', 'gpu-module', 'GPU Module (GPU 模组)', NULL, 'SERIALIZED', 50, true),
  ('dict_cat_cpu', 'category', 'cpu', 'CPU (处理器)', NULL, 'SERIALIZED', 60, true),
  ('dict_cat_memory', 'category', 'memory', 'Memory (内存条)', NULL, 'SERIALIZED', 70, true),
  ('dict_cat_disk', 'category', 'disk', 'Disk / NVMe (磁盘)', NULL, 'SERIALIZED', 80, true),
  ('dict_cat_nic', 'category', 'nic', 'NIC / DPU (网卡)', NULL, 'SERIALIZED', 90, true),
  ('dict_cat_psu', 'category', 'psu', 'PSU (电源)', NULL, 'SERIALIZED', 100, true),
  ('dict_cat_transceiver', 'category', 'transceiver', 'Transceiver (光模块)', NULL, 'BULK', 110, true),
  ('dict_cat_fan', 'category', 'fan', 'Fan (风扇)', NULL, 'BULK', 120, true),
  ('dict_cat_cable', 'category', 'cable', 'Cable / DAC / AOC (线缆)', NULL, 'BULK', 130, true),

  -- Manufacturers
  ('dict_mfr_asrr', 'manufacturer', 'ASRR', 'ASRockRack (ASRR)', NULL, NULL, 10, true),
  ('dict_mfr_nvidia', 'manufacturer', 'NVIDIA', 'NVIDIA', NULL, NULL, 20, true),
  ('dict_mfr_micas', 'manufacturer', 'Micas Networks', 'Micas Networks', NULL, NULL, 30, true),
  ('dict_mfr_samsung', 'manufacturer', 'Samsung', 'Samsung', NULL, NULL, 40, true),
  ('dict_mfr_micron', 'manufacturer', 'Micron', 'Micron', NULL, NULL, 50, true),
  ('dict_mfr_hynix', 'manufacturer', 'SK hynix', 'SK hynix', NULL, NULL, 60, true),
  ('dict_mfr_intel', 'manufacturer', 'Intel', 'Intel', NULL, NULL, 70, true),
  ('dict_mfr_tyan', 'manufacturer', 'TYAN', 'TYAN', NULL, NULL, 80, true),
  ('dict_mfr_cisco', 'manufacturer', 'Cisco', 'Cisco', NULL, NULL, 90, true),
  ('dict_mfr_fortinet', 'manufacturer', 'Fortinet', 'Fortinet', NULL, NULL, 100, true),
  ('dict_mfr_optech', 'manufacturer', 'Optech', 'Optech', NULL, NULL, 110, true),
  ('dict_mfr_finisar', 'manufacturer', 'Finisar', 'Finisar', NULL, NULL, 120, true),
  ('dict_mfr_avago', 'manufacturer', 'Avago', 'Avago', NULL, NULL, 130, true),
  ('dict_mfr_arista', 'manufacturer', 'Arista Networks', 'Arista Networks', NULL, NULL, 140, true),

  -- Models
  ('dict_mod_b200', 'model', 'B200', 'ASRR 8U8X-EGS2-B200', 'ASRR', NULL, 10, true),
  ('dict_mod_b300', 'model', 'B300', 'ASRR 8U16X-GNR2-B300', 'ASRR', NULL, 20, true),
  ('dict_mod_micas_w6940', 'model', 'Micas-W6940', 'M2-W6940-128QC', 'Micas Networks', NULL, 30, true),
  ('dict_mod_micas_w6510_48v8c', 'model', 'M2-W6510-48V8C', 'M2-W6510-48V8C', 'Micas Networks', NULL, 40, true),
  ('dict_mod_micas_w6510_48gt4v', 'model', 'M2-W6510-48GT4V', 'M2-W6510-48GT4V', 'Micas Networks', NULL, 50, true),
  ('dict_mod_q3400_ra', 'model', 'Q3400-RA', 'NVIDIA Q3400-RA IB Switch', 'NVIDIA', NULL, 60, true),
  ('dict_mod_qm9790', 'model', 'QM9790', 'NVIDIA QM9790 IB Switch', 'NVIDIA', NULL, 70, true),
  ('dict_mod_qm9700', 'model', 'QM9700', 'NVIDIA QM9700 IB Switch', 'NVIDIA', NULL, 80, true),
  ('dict_mod_hgx_b300', 'model', 'HGX-B300', 'HGX B300 Baseboard (NVSwitch)', 'NVIDIA', NULL, 90, true),
  ('dict_mod_b300_sxm6', 'model', 'NVIDIA B300 SXM6 AC', 'NVIDIA B300 SXM6 GPU Module', 'NVIDIA', NULL, 100, true),
  ('dict_mod_gpu_3182', 'model', '3182-887-A1', 'NVIDIA GPU Module 3182-887-A1', 'NVIDIA', NULL, 110, true),
  ('dict_mod_bf3220', 'model', 'BF3220', 'NVIDIA BlueField-3 200G DPU', 'NVIDIA', NULL, 120, true),
  ('dict_mod_nvme_3t8', 'model', 'MZQL23T8HCLS-00A07', 'Samsung PM9A3 3.84TB NVMe', 'Samsung', NULL, 130, true),
  ('dict_mod_nvme_960g', 'model', 'MZQL2960HCJR-00A07', 'Samsung PM9A3 960GB NVMe', 'Samsung', NULL, 140, true),
  ('dict_mod_mem_samsung', 'model', 'MDRRWM4QDBC2-3G000', 'Samsung DDR5 RDIMM', 'Samsung', NULL, 150, true),
  ('dict_mod_mem_micron', 'model', 'MTC40F204WS1RC64BC1', 'Micron DDR5 RDIMM', 'Micron', NULL, 160, true),
  ('dict_mod_cpu_6767p', 'model', 'Xeon 6767P', 'Intel Xeon 6767P', 'Intel', NULL, 170, true),
  ('dict_mod_1u10e', 'model', '1U10E-ICX2', 'ASRockRack 1U10E-ICX2', 'ASRR', NULL, 180, true),
  ('dict_mod_1u12e', 'model', '1U12E-EGS2/EVAC', 'ASRockRack 1U12E-EGS2/EVAC', 'ASRR', NULL, 190, true),
  ('dict_mod_fg100f', 'model', 'FortiGate 100F', 'FortiGate 100F Firewall', 'Fortinet', NULL, 200, true),
  ('dict_mod_n3k', 'model', 'N3K-C3524P', 'Cisco N3K-C3524P', 'Cisco', NULL, 210, true)
ON CONFLICT ("kind", "value") DO NOTHING;
