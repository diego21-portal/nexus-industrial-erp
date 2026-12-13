import { Module } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, DatabaseService],
  exports: [AuthService, DatabaseService],
})
export class AuthModule {}
