import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** Gestão de contas pelo admin do sistema. */
@Module({
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
