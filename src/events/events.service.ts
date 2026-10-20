import { Injectable } from '@nestjs/common';
import { Subject, type Observable } from 'rxjs';

/** O que mudou: o SSE só avisa quem enxerga algum desses projetos ou é uma dessas contas. */
export interface ChangeScope {
  projectIds?: string[];
  userIds?: string[];
}

export interface ChangeNotice extends Required<ChangeScope> {
  rev: number;
}

/**
 * Contador de revisão + barramento de mudanças. Toda mutação chama
 * changed(); as abas abertas recebem `change { rev }` e buscam o estado.
 * Fica em memória: com uma instância só da API (o caso aqui) é suficiente.
 */
@Injectable()
export class EventsService {
  private revision = 1;
  private readonly bus = new Subject<ChangeNotice>();

  get rev(): number {
    return this.revision;
  }

  get changes(): Observable<ChangeNotice> {
    return this.bus.asObservable();
  }

  changed(scope: ChangeScope): void {
    this.revision += 1;
    this.bus.next({ rev: this.revision, projectIds: scope.projectIds ?? [], userIds: scope.userIds ?? [] });
  }
}
