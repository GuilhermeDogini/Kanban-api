import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { ActivationInfo, AuthConfig, Me } from '@kanban/contract';
import { AuthService } from './auth.service';
import type { AuthUser } from './auth.types';
import { CurrentUser, Public } from './decorators';
import { ActivateDto } from './dto/activate.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

/** Rotas sensíveis a força bruta: 5 tentativas por minuto por IP. */
export const STRICT_LIMIT = { default: { limit: 5, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('config')
  authConfig(): AuthConfig {
    return this.auth.authConfig();
  }

  @Public()
  @Throttle(STRICT_LIMIT)
  @Post('register')
  register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Me> {
    return this.auth.register(dto, req, res);
  }

  @Public()
  @Throttle(STRICT_LIMIT)
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Me> {
    return this.auth.login(dto, req, res);
  }

  // Pública para sempre conseguir limpar o cookie, mesmo com a sessão já expirada.
  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ ok: true }> {
    return this.auth.logout(req.auth, res);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): Me {
    return this.auth.me(user);
  }

  @Public()
  @Throttle(STRICT_LIMIT)
  @Get('activation/:token')
  activationInfo(@Param('token') token: string): Promise<ActivationInfo> {
    return this.auth.activationInfo(token);
  }

  @Public()
  @Throttle(STRICT_LIMIT)
  @Post('activate')
  @HttpCode(200)
  activate(@Body() dto: ActivateDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Me> {
    return this.auth.activate(dto, req, res);
  }
}
