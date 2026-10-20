import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config';
import { PrismaClient } from '../generated/prisma/client';

/** Uma instância por processo (cada PrismaClient abre um pool de conexões). */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Conexão ociosa sai do pool antes que o Postgres/proxy a derrube (ex.: depois de a máquina dormir).
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl, idleTimeoutMillis: 30_000 }) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
