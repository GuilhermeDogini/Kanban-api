import { notFound } from '../common/errors';
import type { ObjectHead, ObjectStorage } from './types';

interface Stored {
  body: Buffer;
  contentType: string;
}

/** Bucket em memória para os testes. `put` simula o PUT do navegador. */
export class MemoryStorage implements ObjectStorage {
  readonly configured = true;
  readonly objects = new Map<string, Stored>();

  async presignPut(key: string, contentType: string): Promise<string> {
    return `memory://put/${encodeURIComponent(key)}?type=${encodeURIComponent(contentType)}`;
  }

  async presignGet(key: string): Promise<string> {
    if (!this.objects.has(key)) throw notFound('arquivo não encontrado');
    return `memory://get/${encodeURIComponent(key)}`;
  }

  async head(key: string): Promise<ObjectHead | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return { size: stored.body.length, contentType: stored.contentType };
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deleteMany(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
  }
}
