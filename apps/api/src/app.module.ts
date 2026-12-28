import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { HealthController } from './health/health.controller.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { ProductionModule } from './production/production.module.js';
import { PurchasesModule } from './purchases/purchases.module.js';
import { WorkOrdersModule } from './work-orders/work-orders.module.js';

@Module({
  imports: [AuthModule, OrganizationsModule, InventoryModule, PurchasesModule, WorkOrdersModule, MaintenanceModule, DocumentsModule, ProductionModule, OperationsModule],
  controllers: [HealthController],
})
export class AppModule {}
