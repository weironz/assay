import { AssetImportService } from './import.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createAttachmentUploadOptions } from '../attachments/limits';
import {
  CurrentUser,
  RequireAnyPermission,
  RequirePermissions,
} from '../auth/decorators';
import { AuthUser } from '../auth/auth.types';
import { AssetsService } from './assets.service';
import { InventoryService } from './inventory.service';
import { PlatformService } from './platform.service';
import { BusinessFilesService } from './files.service';
import { BusinessWriteGuard } from './business-write.guard';
import {
  AssetImportInput,
  AssetInput,
  AssetQuery,
  DepartmentInput,
  DictionaryItemInput,
  InventoryInput,
  InventoryQuery,
  MembershipInput,
  PartImportInput,
  PartInput,
  PartQuery,
  RegisterFaultyUnitInput,
  SparePartUnitQuery,
  SparePartUnitRmaInput,
  WarehouseInput,
} from './dto';
const attachmentUpload = createAttachmentUploadOptions();
function downloadCSV(res: Response, name: string, contents: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
  res.send(contents);
}

@Controller()
export class OperationsController {
  constructor(
    private readonly importer: AssetImportService,
    private readonly assets: AssetsService,
    private readonly inventory: InventoryService,
    private readonly platform: PlatformService,
    private readonly files: BusinessFilesService,
  ) {}
  @Get('platform/overview') overview(@CurrentUser() u: AuthUser) {
    return this.platform.overview(u);
  }
  @Get('platform/options') @RequirePermissions('platform:directory') options() {
    return this.platform.options();
  }
  @Get('platform/dictionaries')
  @RequirePermissions('platform:directory')
  dictionaries() {
    return this.platform.dictionaries();
  }
  @Post('platform/dictionaries')
  @RequirePermissions('inventory:manage')
  createDictionaryItem(
    @CurrentUser() u: AuthUser,
    @Body() d: DictionaryItemInput,
  ) {
    return this.platform.saveDictionaryItem(u, d);
  }
  @Put('platform/dictionaries/:id')
  @RequirePermissions('inventory:manage')
  updateDictionaryItem(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: DictionaryItemInput,
  ) {
    return this.platform.saveDictionaryItem(u, d, id);
  }
  @Delete('platform/dictionaries/:id')
  @RequirePermissions('inventory:manage')
  deleteDictionaryItem(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.platform.deleteDictionaryItem(u, id);
  }
  @Get('departments') @RequirePermissions('organization:manage') departments() {
    return this.platform.departments();
  }
  @Get('departments/members')
  @RequirePermissions('organization:manage')
  members() {
    return this.platform.members();
  }
  @Post('departments') @RequirePermissions('organization:manage') department(
    @CurrentUser() u: AuthUser,
    @Body() d: DepartmentInput,
  ) {
    return this.platform.department(u, d);
  }
  @Put('departments/:id')
  @RequirePermissions('organization:manage')
  updateDepartment(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: DepartmentInput,
  ) {
    return this.platform.department(u, d, id);
  }
  @Patch('departments/members/:id')
  @RequirePermissions('organization:manage')
  membership(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: MembershipInput,
  ) {
    return this.platform.membership(u, id, d.departmentId);
  }
  @Get('assets') @RequirePermissions('asset:read') listAssets(
    @Query() q: AssetQuery,
  ) {
    return this.assets.list(q);
  }
  @Get('assets/export') @RequirePermissions('asset:read') async exportAssets(
    @Query() q: AssetQuery,
    @Res() r: Response,
  ) {
    downloadCSV(r, 'assets.csv', await this.assets.export(q));
  }
  @Post('assets/import/preview')
  @RequirePermissions('asset:manage')
  previewImport(@Body() d: AssetImportInput) {
    return this.importer.preview(d);
  }
  @Post('assets/import/commit')
  @RequirePermissions('asset:manage')
  commitImport(@CurrentUser() u: AuthUser, @Body() d: AssetImportInput) {
    return this.importer.commit(u, d);
  }
  @Get('assets/import/netbox') @RequirePermissions('asset:manage') netbox() {
    return this.importer.netbox();
  }
  @Get('assets/:id') @RequirePermissions('asset:read') asset(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
  ) {
    return this.assets.get(u, id);
  }
  @Post('assets') @RequirePermissions('asset:manage') newAsset(
    @CurrentUser() u: AuthUser,
    @Body() d: AssetInput,
  ) {
    return this.assets.save(u, d);
  }
  @Put('assets/:id') @RequirePermissions('asset:manage') updateAsset(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: AssetInput,
  ) {
    return this.assets.save(u, d, id);
  }
  @Post('assets/:id/register') @RequirePermissions('asset:manage') register(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
  ) {
    return this.assets.register(u, id);
  }
  @Delete('assets/:id') @RequirePermissions('asset:manage') deleteAsset(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
  ) {
    return this.assets.remove(u, id);
  }
  @Get('spare-parts') @RequirePermissions('inventory:read') parts(
    @Query() q: PartQuery,
  ) {
    return this.inventory.parts(q);
  }
  @Post('spare-parts/import/preview')
  @RequirePermissions('inventory:manage')
  previewPartsImport(@Body() d: PartImportInput) {
    return this.inventory.previewPartsImport(d);
  }
  @Post('spare-parts/import/commit')
  @RequirePermissions('inventory:manage')
  commitPartsImport(
    @CurrentUser() u: AuthUser,
    @Body() d: PartImportInput,
  ) {
    return this.inventory.commitPartsImport(u, d);
  }
  @Get('spare-parts/:id') @RequirePermissions('inventory:read') part(
    @Param('id') id: string,
  ) {
    return this.inventory.part(id);
  }
  @Post('spare-parts') @RequirePermissions('inventory:manage') newPart(
    @CurrentUser() u: AuthUser,
    @Body() d: PartInput,
  ) {
    return this.inventory.savePart(u, d);
  }
  @Put('spare-parts/:id') @RequirePermissions('inventory:manage') updatePart(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: PartInput,
  ) {
    return this.inventory.savePart(u, d, id);
  }
  @Delete('spare-parts/:id') @RequirePermissions('inventory:manage') deletePart(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
  ) {
    return this.inventory.removePart(u, id);
  }
  @Get('spare-part-units') @RequirePermissions('inventory:read') units(
    @CurrentUser() u: AuthUser,
    @Query() q: SparePartUnitQuery,
  ) {
    return this.inventory.units(u, q);
  }
  @Post('spare-part-units/faulty')
  @RequireAnyPermission('inventory:operate', 'inventory:manage')
  registerFaultyUnit(
    @CurrentUser() u: AuthUser,
    @Body() d: RegisterFaultyUnitInput,
  ) {
    return this.inventory.registerFaultyUnit(u, d);
  }
  @Patch('spare-part-units/:id/rma')
  @RequireAnyPermission('inventory:operate', 'inventory:manage')
  rmaUnit(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: SparePartUnitRmaInput,
  ) {
    return this.inventory.rmaUnit(u, id, d);
  }
  @Get('warehouses') @RequirePermissions('inventory:read') warehouses() {
    return this.inventory.warehouses();
  }
  @Post('warehouses') @RequirePermissions('inventory:manage') warehouse(
    @CurrentUser() u: AuthUser,
    @Body() d: WarehouseInput,
  ) {
    return this.inventory.saveWarehouse(u, d);
  }
  @Put('warehouses/:id')
  @RequirePermissions('inventory:manage')
  updateWarehouse(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() d: WarehouseInput,
  ) {
    return this.inventory.saveWarehouse(u, d, id);
  }
  @Delete('warehouses/:id')
  @RequirePermissions('inventory:manage')
  deleteWarehouse(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.inventory.removeWarehouse(u, id);
  }
  @Get('inventory/balances') @RequirePermissions('inventory:read') balances(
    @Query() q: InventoryQuery,
  ) {
    return this.inventory.balances(q);
  }
  @Get('inventory/operations') @RequirePermissions('inventory:read') operations(
    @CurrentUser() u: AuthUser,
    @Query() q: InventoryQuery,
  ) {
    return this.inventory.operations(u, q);
  }
  @Get('inventory/export')
  @RequirePermissions('inventory:read')
  async exportInventory(
    @CurrentUser() u: AuthUser,
    @Query() q: InventoryQuery,
    @Res() r: Response,
  ) {
    downloadCSV(r, 'inventory.csv', await this.inventory.export(u, q));
  }
  @Post('inventory/operations')
  @RequireAnyPermission('inventory:operate', 'inventory:manage')
  postInventory(@CurrentUser() u: AuthUser, @Body() d: InventoryInput) {
    return this.inventory.post(u, d);
  }
  @Get('operations/:kind/:id/activity') activity(
    @CurrentUser() u: AuthUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    return this.platform.activity(u, kind, id);
  }
  @Get('operations/:kind/:id/attachments') attachments(
    @CurrentUser() u: AuthUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    return this.files.list(u, kind, id);
  }
  @Post('operations/:kind/:id/attachments')
  @UseGuards(BusinessWriteGuard)
  @UseInterceptors(FileInterceptor('file', attachmentUpload))
  upload(
    @CurrentUser() u: AuthUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @UploadedFile() f: Express.Multer.File,
  ) {
    return this.files.upload(u, kind, id, f);
  }
  @Get('operations/attachments/:id/download') async download(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Res() r: Response,
  ) {
    const { record, stream } = await this.files.download(u, id);
    r.setHeader('Content-Type', 'application/octet-stream');
    r.setHeader('X-Content-Type-Options', 'nosniff');
    r.setHeader('Content-Length', String(record.fileSize));
    r.setHeader(
      'Content-Disposition',
      "attachment; filename*=UTF-8''" + encodeURIComponent(record.fileName),
    );
    r.on('close', () => stream.destroy());
    stream.on('error', () => r.destroy());
    stream.pipe(r);
  }
}
