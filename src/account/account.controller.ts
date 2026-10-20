import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { ApiTokenInfo, CreatedApiToken, McpConnection, Me, SessionInfo } from '@kanban/contract';
import { STRICT_LIMIT } from '../auth/auth.controller';
import type { AuthContext, AuthUser } from '../auth/auth.types';
import { CurrentAuth, CurrentUser } from '../auth/decorators';
import { SessionService } from '../auth/session.service';
import { OauthService } from '../mcp/oauth.service';
import { AccountService } from './account.service';
import { ApiTokensService } from './api-tokens.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { CreateTokenDto } from './dto/create-token.dto';
import { UpdateAccountDto } from './dto/update-account.dto';

@Controller('account')
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly tokens: ApiTokensService,
    private readonly sessions: SessionService,
    private readonly oauth: OauthService,
  ) {}

  @Patch()
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateAccountDto): Promise<Me> {
    return this.account.update(user, dto);
  }

  @Throttle(STRICT_LIMIT)
  @Post('password')
  @HttpCode(200)
  changePassword(@CurrentAuth() auth: AuthContext, @Body() dto: ChangePasswordDto): Promise<{ ok: true }> {
    return this.account.changePassword(auth, dto);
  }

  @Get('sessions')
  listSessions(@CurrentAuth() auth: AuthContext): Promise<SessionInfo[]> {
    return this.account.listSessions(auth);
  }

  @Delete('sessions')
  endOtherSessions(@CurrentAuth() auth: AuthContext): Promise<{ ok: true; ended: number }> {
    return this.account.endOtherSessions(auth);
  }

  @Delete('sessions/:id')
  async endSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const wasCurrent = await this.account.endSession(auth, id);
    if (wasCurrent) this.sessions.clearCookie(res);
    return { ok: true };
  }

  @Get('tokens')
  listTokens(@CurrentUser() user: AuthUser): Promise<ApiTokenInfo[]> {
    return this.tokens.list(user);
  }

  @Post('tokens')
  createToken(@CurrentAuth() auth: AuthContext, @Body() dto: CreateTokenDto): Promise<CreatedApiToken> {
    return this.tokens.create(auth, dto.name);
  }

  @Delete('tokens/:id')
  revokeToken(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.tokens.revoke(user, id);
  }

  @Get('mcp-clients')
  listMcpClients(@CurrentUser() user: AuthUser): Promise<McpConnection[]> {
    return this.oauth.listConnections(user);
  }

  @Delete('mcp-clients/:id')
  revokeMcpClient(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.oauth.revokeConnection(user, id);
  }
}
