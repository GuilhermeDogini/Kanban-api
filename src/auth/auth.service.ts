import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ActivateInput, ActivationInfo, AuthConfig, LoginInput, Me, RegisterInput } from '@kanban/contract';
import { AccessService } from '../access/access.service';
import { toMe } from '../account/users';
import { config } from '../config';
import { bad, conflict, forbidden, unauthorized } from '../common/errors';
import { normalizeEmail } from '../common/text';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import type { User } from '../generated/prisma/client';
import { ActivationService } from './activation.service';
import type { AuthContext, AuthUser } from './auth.types';
import { hashPassword, passwordProblem, randomToken, verifyPassword } from './crypto';
import { SessionService } from './session.service';

export const WRONG_CREDENTIALS = 'e-mail ou senha incorretos';
export const REGISTRATION_CLOSED = 'o cadastro está fechado — peça um convite a quem administra o quadro';
export const EMAIL_TAKEN = 'esse e-mail já está cadastrado — entre com ele ou use o link de convite que você recebeu';

@Injectable()
export class AuthService {
  /** Hash descartável: e-mail inexistente custa o mesmo scrypt que senha errada. */
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly activation: ActivationService,
    private readonly events: EventsService,
    private readonly access: AccessService,
  ) {}

  authConfig(): AuthConfig {
    return { registration: config.registrationOpen };
  }

  /**
   * Cadastro aberto: a conta nasce ativa, sem projetos, e já entra. E-mail já
   * usado é recusado mesmo se a conta estiver pendente — senão alguém tomaria
   * um convite (e os projetos dele) sem ter o link.
   */
  async register(input: RegisterInput, req: Request, res: Response): Promise<Me> {
    if (!config.registrationOpen) throw forbidden(REGISTRATION_CLOSED);
    const problem = passwordProblem(input.password);
    if (problem) throw bad(problem);
    const email = normalizeEmail(input.email);
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) throw conflict(EMAIL_TAKEN);
    const user = await this.prisma.user.create({
      data: { name: input.name.trim(), email, passwordHash: await hashPassword(input.password), status: 'active', systemRole: 'user' },
    });
    await this.sessions.start(user.id, req, res);
    return toMe(user);
  }

  async login(input: LoginInput, req: Request, res: Response): Promise<Me> {
    const user = await this.verifyCredentials(input.email, input.password);
    await this.sessions.start(user.id, req, res);
    return toMe(user);
  }

  /** Mesma resposta para e-mail inexistente, senha errada, conta pendente ou desativada. */
  async verifyCredentials(email: string, password: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
    const ok = await verifyPassword(password, user?.passwordHash ?? (await this.getDummyHash()));
    if (!user || !ok || !user.passwordHash || user.status !== 'active') throw unauthorized(WRONG_CREDENTIALS);
    return user;
  }

  async logout(auth: AuthContext | undefined, res: Response): Promise<{ ok: true }> {
    if (auth?.via === 'session' && auth.sessionId) await this.sessions.end(auth.sessionId);
    this.sessions.clearCookie(res);
    return { ok: true };
  }

  me(user: AuthUser): Me {
    return toMe(user);
  }

  activationInfo(token: string): Promise<ActivationInfo> {
    return this.activation.info(token);
  }

  async activate(input: ActivateInput, req: Request, res: Response): Promise<Me> {
    const user = await this.activation.activate(input);
    await this.sessions.start(user.id, req, res);
    const projectIds = await this.access.visibleProjectIds(user.id);
    this.events.changed({ userIds: [user.id], projectIds });
    return toMe(user);
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= hashPassword(randomToken());
    return this.dummyHash;
  }
}
