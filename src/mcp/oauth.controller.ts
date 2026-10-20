import { Body, Controller, Get, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { OauthConsentPreview, OauthConsentResult } from '@kanban/contract';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public } from '../auth/decorators';
import { formErrorMessage, isFormPost, queryWithErro, sendOauthReturn } from './oauth-return';
import { OauthError } from './oauth.error';
import { OauthService } from './oauth.service';

@Controller('oauth')
export class OauthController {
  private readonly log = new Logger('OAuth');

  constructor(private readonly oauth: OauthService) {}

  /** O aplicativo abre esta URL; redireciona para a tela #/autorizar no front. */
  @Public()
  @Get('authorize')
  authorize(@Req() req: Request, @Res() res: Response): void {
    const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    res.redirect(302, this.oauth.consentPageUrl(q));
  }

  @Public()
  @Post('register')
  @HttpCode(201)
  register(@Body() body: unknown): Promise<Record<string, unknown>> {
    return this.oauth.register(body);
  }

  @Public()
  @Post('token')
  @HttpCode(200)
  async token(@Req() req: Request): Promise<Record<string, unknown>> {
    const grant = typeof req.body?.grant_type === 'string' ? req.body.grant_type : '?';
    try {
      const tokens = await this.oauth.token(req);
      this.log.log(`token emitido (${grant})`);
      return tokens;
    } catch (err) {
      if (err instanceof OauthError) this.log.warn(`token recusado (${grant}): ${err.code} — ${err.description}`);
      throw err;
    }
  }

  @Get('consent-preview')
  preview(@Query() query: Record<string, string>): Promise<OauthConsentPreview> {
    return this.oauth.preview(query);
  }

  @Post('consent')
  async consent(
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, string>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.finishConsent(req, res, () => this.oauth.consent(user, body), body);
  }

  @Post('deny')
  async deny(@Body() body: Record<string, string>, @Req() req: Request, @Res() res: Response): Promise<void> {
    await this.finishConsent(req, res, () => this.oauth.deny(body), body);
  }

  private async finishConsent(
    req: Request,
    res: Response,
    run: () => Promise<OauthConsentResult>,
    body: Record<string, string>,
  ): Promise<void> {
    const form = isFormPost(req);
    try {
      const result = await run();
      if (form) {
        sendOauthReturn(res, result.redirectTo);
        return;
      }
      res.status(200).json(result);
    } catch (err) {
      if (form) {
        res.redirect(302, this.oauth.consentPageUrl(queryWithErro(body, formErrorMessage(err))));
        return;
      }
      throw err;
    }
  }
}
