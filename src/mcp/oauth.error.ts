import { HttpException } from '@nestjs/common';

export type OauthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'unauthorized_client'
  | 'unsupported_grant_type'
  | 'invalid_scope'
  | 'access_denied'
  | 'invalid_token'
  | 'insufficient_scope'
  | 'invalid_client_metadata'
  | 'invalid_target';

/** Erro no formato RFC 6749: { error, error_description }. */
export class OauthError extends HttpException {
  readonly code: OauthErrorCode;
  readonly description: string;

  constructor(code: OauthErrorCode, description: string, status: number) {
    super({ error: code, error_description: description }, status);
    this.code = code;
    this.description = description;
  }
}

export const oauthBad = (code: OauthErrorCode, description: string, status = 400): OauthError =>
  new OauthError(code, description, status);
