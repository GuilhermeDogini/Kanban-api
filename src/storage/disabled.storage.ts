import { bad } from '../common/errors';
import type { ObjectHead, ObjectStorage } from './types';

/** Sem credencial: o resto da API sobe; enviar/baixar anexo responde 400. */
export class DisabledStorage implements ObjectStorage {
  readonly configured = false;

  presignPut(): Promise<string> {
    throw bad('o armazenamento de anexos não está configurado');
  }

  presignGet(): Promise<string> {
    throw bad('o armazenamento de anexos não está configurado');
  }

  async head(): Promise<ObjectHead | null> {
    return null;
  }

  async delete(): Promise<void> {
    /* sem bucket, não há objeto para apagar */
  }

  async deleteMany(): Promise<void> {
    /* sem bucket, não há objeto para apagar */
  }
}
