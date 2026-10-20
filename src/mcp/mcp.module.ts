import { Module } from '@nestjs/common';
import { DomainModule } from '../domain/domain.module';
import { McpHttp } from './http';
import { OauthController } from './oauth.controller';
import { OauthService } from './oauth.service';

@Module({
  imports: [DomainModule],
  controllers: [OauthController],
  providers: [OauthService, McpHttp],
  exports: [OauthService, McpHttp],
})
export class McpModule {}
