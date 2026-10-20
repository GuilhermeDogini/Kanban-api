/** Contrato do armazenamento de objetos. A API nunca lê o arquivo inteiro. */

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_MAX_PER_ISSUE = 20;
export const ATTACHMENT_MAX_PER_COMMENT = 5;
export const ATTACHMENT_NAME_MAX = 200;
export const ATTACHMENT_URL_SECONDS = 5 * 60;

export const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'] as const;
export type AttachmentContentType = (typeof ATTACHMENT_TYPES)[number];

export const isAttachmentType = (v: string): v is AttachmentContentType =>
  (ATTACHMENT_TYPES as readonly string[]).includes(v);

export interface ObjectHead {
  size: number;
  contentType: string;
}

export interface ObjectStorage {
  configured: boolean;
  presignPut(key: string, contentType: string): Promise<string>;
  presignGet(key: string): Promise<string>;
  head(key: string): Promise<ObjectHead | null>;
  delete(key: string): Promise<void>;
  deleteMany(keys: readonly string[]): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
