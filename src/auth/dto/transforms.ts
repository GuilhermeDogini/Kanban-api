import { Transform } from 'class-transformer';
import { normalizeEmail } from '../../common/text';

// Nos DTOs, o class-validator roda os decorators de baixo para cima e para no
// primeiro erro: o de tipo (IsString) fica por último, junto da propriedade.

export const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

export const NormalizeEmail = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? normalizeEmail(value) : value));

/** RFC 5321: endereço completo com no máximo 254 caracteres. */
export const EMAIL_MAX = 254;
export const NAME_MAX = 60;
export const PASSWORD_MAX = 200;
export const TOKEN_MAX = 200;
