import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { HealthController } from './health/health.controller.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';

@Module({
  imports: [AuthModule, OrganizationsModule, InventoryModule],
  controllers: [HealthController],
})
export class AppModule {}
