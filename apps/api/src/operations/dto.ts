import { Type } from 'class-transformer';
import {
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PageQuery {
  @IsOptional() @IsString() @MaxLength(120) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
export class AssetQuery extends PageQuery {
  @IsOptional()
  @IsIn([
    'PENDING_REGISTRATION',
    'IN_STOCK',
    'IN_USE',
    'MAINTENANCE',
    'RETIRED',
  ])
  status?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() datacenterId?: string;
  @IsOptional() @IsString() clusterId?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(120) model?: string;
  @IsOptional()
  @IsIn(['UNCONFIRMED', 'OWNED', 'LEASED', 'CUSTOMER'])
  ownership?: string;
  @IsOptional() @IsIn(['yes', 'no']) registered?: string;
}
export class PartQuery extends PageQuery {
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(120) model?: string;
  @IsOptional() @IsString() @MaxLength(120) compatibleModel?: string;
  @IsOptional() @IsIn(['BULK', 'SERIALIZED']) trackingMode?: string;
  @IsOptional() @IsIn(['true', 'false']) active?: string;
  @IsOptional() @IsIn(['true', 'false']) lowStock?: string;
  @IsOptional() @IsString() warehouseId?: string;
}
export class InventoryQuery extends PageQuery {
  @IsOptional() @IsString() sparePartId?: string;
  @IsOptional() @IsString() warehouseId?: string;
  @IsOptional() @IsString() datacenterId?: string;
  @IsOptional() @IsString() assetId?: string;
  @IsOptional() @IsString() ticketId?: string;
  @IsOptional()
  @IsIn(['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'REVERSAL'])
  type?: string;
}
export class SparePartUnitQuery extends PageQuery {
  @IsOptional() @IsString() sparePartId?: string;
  @IsOptional() @IsString() warehouseId?: string;
  @IsOptional() @IsString() datacenterId?: string;
  @IsOptional() @IsString() assetId?: string;
  @IsOptional() @IsString() ticketId?: string;
  @IsOptional()
  @IsIn(['IN_STOCK', 'INSTALLED', 'FAULTY', 'RMA_OUT', 'SCRAPPED'])
  status?: string;
}
export class AssetInput {
  @IsOptional() @IsString() @MaxLength(160) ownerName?: string;
  @IsOptional()
  @IsIn(['UNCONFIRMED', 'OWNED', 'LEASED', 'CUSTOMER'])
  ownership?: string;
  @IsOptional() @IsString() @MaxLength(100) rackName?: string;
  @IsOptional() @IsString() @MaxLength(30) rackUnit?: string;
  @IsOptional() @IsBoolean() labelVerified?: boolean;
  @IsOptional() @IsString() @Matches(/^GS-\d{6,9}$/) code?: string;
  @IsString() @Length(1, 160) name!: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(120) model?: string;
  @IsOptional() @IsString() @MaxLength(160) serialNumber?: string;
  @IsOptional() @IsString() @MaxLength(200) location?: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional()
  @IsIn([
    'PENDING_REGISTRATION',
    'IN_STOCK',
    'IN_USE',
    'MAINTENANCE',
    'RETIRED',
  ])
  status?: string;
  @IsOptional() @IsString() custodianId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() datacenterId?: string;
  @IsOptional() @IsString() clusterId?: string;
  @IsOptional() @IsDateString() purchaseDate?: string;
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  purchaseCost?: string;
  @IsOptional() @IsString() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @IsDateString() warrantyUntil?: string;
}
export class PartInput {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
  sku?: string;
  @IsString() @Length(1, 160) name!: string;
  @IsOptional() @IsString() @MaxLength(64) warehouseId?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(120) model?: string;
  @IsOptional() @IsString() @MaxLength(120) bomPartNumber?: string;
  @IsOptional() @IsString() @MaxLength(120) partNumber?: string;
  @IsOptional() @IsString() @MaxLength(300) compatibleModels?: string;
  @IsOptional() @IsIn(['BULK', 'SERIALIZED']) trackingMode?: string;
  @IsString() @Length(1, 20) unit!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(100000000) minimumStock = 0;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class PartImportRow {
  @IsOptional() @IsString() @MaxLength(64) sku?: string;
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(160) warehouse?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(120) model?: string;
  @IsOptional() @IsString() @MaxLength(120) bomPartNumber?: string;
  @IsOptional() @IsString() @MaxLength(120) partNumber?: string;
  @IsOptional() @IsString() @MaxLength(300) compatibleModels?: string;
  @IsOptional() @IsString() @MaxLength(40) trackingMode?: string;
  @IsOptional() @IsString() @MaxLength(20) unit?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000000) minimumStock?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
}
export class PartImportInput {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PartImportRow)
  rows!: PartImportRow[];
  @IsOptional() @IsString() @MaxLength(64) warehouseId?: string;
  @IsOptional() @IsString() @Matches(/^[a-f0-9]{64}$/) fingerprint?: string;
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{16,100}$/)
  idempotencyKey?: string;
}
export class WarehouseInput {
  @IsString()
  @Length(1, 64)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
  code!: string;
  @IsString() @Length(1, 160) name!: string;
  @IsOptional() @IsString() @MaxLength(200) location?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class DepartmentInput {
  @IsString() @Length(1, 100) name!: string;
  @IsOptional() @IsString() parentId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class MembershipInput {
  @IsOptional() @IsString() departmentId?: string;
}
export class InventoryInput {
  @IsIn(['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'REVERSAL'])
  type!: string;
  @IsOptional() @IsString() sparePartId?: string;
  @IsOptional() @IsString() warehouseId?: string;
  @IsOptional() @IsString() destinationWarehouseId?: string;
  @IsOptional() @IsString() datacenterId?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000000)
  quantity?: number;
  @IsString() @Length(1, 1000) reason!: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{16,100}$/) idempotencyKey!: string;
  @IsOptional() @IsString() ticketId?: string;
  @IsOptional() @IsString() assetId?: string;
  @IsOptional() @IsString() reversesId?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(160, { each: true })
  serialNumbers?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  unitIds?: string[];
  @IsOptional() @IsString() @MaxLength(120) slotLocation?: string;
  @IsOptional() @IsString() @MaxLength(160) returnedFaultySerial?: string;
  @IsOptional() @IsDateString() purchaseDate?: string;
  @IsOptional() @IsDateString() warrantyUntil?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class SparePartUnitRmaInput {
  @IsIn(['MARK_FAULTY', 'START_RMA', 'RECEIVE_REPLACEMENT', 'SCRAP'])
  action!: string;
  @IsOptional() @IsString() @MaxLength(120) rmaNumber?: string;
  @IsOptional() @IsString() @MaxLength(120) rmaVendor?: string;
  @IsOptional() @IsString() @MaxLength(160) replacementSerial?: string;
  @IsOptional() @IsString() warehouseId?: string;
  @IsOptional() @IsDateString() warrantyUntil?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{16,100}$/) idempotencyKey?: string;
}

export class RegisterFaultyUnitInput {
  @IsString() @Length(1, 64) sparePartId!: string;
  @IsString() @Length(1, 160) serialNumber!: string;
  @IsOptional() @IsString() @MaxLength(64) warehouseId?: string;
  @IsOptional() @IsString() @MaxLength(64) datacenterId?: string;
  @IsOptional() @IsString() @MaxLength(64) assetId?: string;
  @IsOptional() @IsString() @MaxLength(64) ticketId?: string;
  @IsOptional() @IsString() @MaxLength(120) slotLocation?: string;
  @IsOptional() @IsIn(['FAULTY', 'RMA_OUT']) status?: string;
  @IsOptional() @IsString() @MaxLength(120) rmaNumber?: string;
  @IsOptional() @IsString() @MaxLength(120) rmaVendor?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class DictionaryItemInput {
  @IsIn(['category', 'manufacturer', 'model'])
  kind!: string;
  @IsString() @Length(1, 120) value!: string;
  @IsOptional() @IsString() @MaxLength(160) label?: string;
  @IsOptional() @IsString() @MaxLength(120) parentValue?: string;
  @IsOptional() @IsIn(['BULK', 'SERIALIZED']) defaultTrackingMode?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class AssetImportRow {
  @IsString() @Length(1, 160) name!: string;
  @IsString() @Length(1, 100) site!: string;
  @IsOptional() @IsString() @Matches(/^GS-\d{6,9}$/) code?: string;
  @IsOptional() @IsString() @MaxLength(160) serialNumber?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(120) model?: string;
  @IsOptional() @IsString() @MaxLength(100) rackName?: string;
  @IsOptional() @IsString() @MaxLength(30) rackUnit?: string;
  @IsOptional() @IsString() @MaxLength(60) sourceStatus?: string;
  @IsIn(['netbox', 'excel']) sourceSystem!: string;
  @IsString() @Length(1, 100) sourceRecordId!: string;
}
export class AssetImportInput {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AssetImportRow)
  rows!: AssetImportRow[];
  @IsOptional() @IsString() @Matches(/^[a-f0-9]{64}$/) fingerprint?: string;
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{16,100}$/)
  idempotencyKey?: string;
}
