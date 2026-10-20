import { Injectable } from '@nestjs/common';
import type { ProjectRole } from '@kanban/contract';
import { forbidden, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { Issue, Project } from '../generated/prisma/client';
import type { AuthUser } from '../auth/auth.types';

const ISSUE_KEY = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/;

/**
 * Quem pode ver e mexer em quê. Cada pessoa só enxerga os projetos de que é
 * membro; quem não é membro recebe 404 (não revela que o projeto existe).
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  async roleIn(userId: string, projectId: string): Promise<ProjectRole | null> {
    const m = await this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
    return m?.role ?? null;
  }

  async visibleProjectIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.projectMember.findMany({ where: { userId }, select: { projectId: true } });
    return rows.map((r) => r.projectId);
  }

  /** Projeto por id ou chave, garantindo que a pessoa é membro. */
  async project(user: AuthUser, ref: string): Promise<{ project: Project; role: ProjectRole }> {
    const key = ref.trim().toUpperCase();
    const project = await this.prisma.project.findFirst({ where: { OR: [{ id: ref }, { key }] } });
    const role = project ? await this.roleIn(user.id, project.id) : null;
    if (!project || !role) throw notFound(`projeto "${ref}" não encontrado`);
    return { project, role };
  }

  /** Igual a project(), mas exige ser admin do projeto. */
  async projectAsAdmin(user: AuthUser, ref: string): Promise<Project> {
    const { project, role } = await this.project(user, ref);
    if (role !== 'admin') throw forbidden('só um admin do projeto pode fazer isso');
    return project;
  }

  /** Issue por id ou chave (PROJ-12), garantindo acesso ao projeto dela. */
  async issue(user: AuthUser, ref: string): Promise<{ issue: Issue; project: Project; role: ProjectRole }> {
    const issue = await this.findIssue(ref);
    const role = issue ? await this.roleIn(user.id, issue.projectId) : null;
    if (!issue || !role) throw notFound(`issue "${ref}" não encontrada`);
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: issue.projectId } });
    return { issue, project, role };
  }

  private async findIssue(ref: string): Promise<Issue | null> {
    const byId = await this.prisma.issue.findUnique({ where: { id: ref } });
    if (byId) return byId;
    const m = ref.trim().toUpperCase().match(ISSUE_KEY);
    if (!m) return null;
    return this.prisma.issue.findFirst({ where: { number: Number(m[2]), project: { key: m[1] } } });
  }
}
