import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AccessModule } from './access/access.module';
import { AccountModule } from './account/account.module';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { DomainModule } from './domain/domain.module';
import { EventsModule } from './events/events.module';
import { McpModule } from './mcp/mcp.module';
import { HealthController } from './health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { StorageModule } from './storage/storage.module';

@Module({
  imports: [
    // Limite geral por IP; rotas sensíveis (login, ativação) têm limite próprio, bem menor.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 600 }]),
    PrismaModule,
    StorageModule,
    EventsModule,
    AccessModule,
    AuthModule,
    AccountModule,
    AdminModule,
    DomainModule,
    McpModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
