import { Module } from '@nestjs/common';
import { McpModule } from '../mcp/mcp.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { ApiTokensService } from './api-tokens.service';
import { MembersController } from './members/members.controller';
import { MembersService } from './members/members.service';

/** Conta de quem está logado (perfil, senha, sessões, tokens) e membros dos projetos. */
@Module({
  imports: [McpModule],
  controllers: [AccountController, MembersController],
  providers: [AccountService, ApiTokensService, MembersService],
})
export class AccountModule {}
