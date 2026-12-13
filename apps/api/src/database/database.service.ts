import { Injectable, type OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const HEALTH_TIMEOUT_MS = 1_500;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly client: PrismaClient | undefined;

  constructor() {
    const connectionString = process.env.DATABASE_URL ?? '';
    const url = URL.parse(connectionString);
    if (
      !url?.hostname ||
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.pathname.length < 2
    ) {
      return;
    }

    this.client = new PrismaClient({
      adapter: new PrismaPg({
        connectionString,
        connectionTimeoutMillis: HEALTH_TIMEOUT_MS,
        query_timeout: HEALTH_TIMEOUT_MS,
        statement_timeout: HEALTH_TIMEOUT_MS,
      }),
    });
  }

  async verifyConnection(): Promise<void> {
    await this.getClient().$queryRaw`SELECT 1`;
  }

  getClient(): PrismaClient {
    if (!this.client) throw new ServiceUnavailableException('Database unavailable.');
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.$disconnect();
  }
}
