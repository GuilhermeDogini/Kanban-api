import { ValidateBy, type ValidationOptions } from 'class-validator';

/** Número ou texto ("3,5"): a interpretação fina fica nas regras (rules.ts). */
export const IsNumberOrText = (options: ValidationOptions): PropertyDecorator =>
  ValidateBy(
    {
      name: 'isNumberOrText',
      validator: { validate: (v: unknown) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) },
    },
    options,
  );

/** Lista de textos ou texto separado por vírgulas. */
export const IsTextOrTextList = (options: ValidationOptions): PropertyDecorator =>
  ValidateBy(
    {
      name: 'isTextOrTextList',
      validator: { validate: (v: unknown) => typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string')) },
    },
    options,
  );
