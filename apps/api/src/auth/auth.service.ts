import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { DatabaseService } from '../database/database.service.js';
import { readCredentials, readOrganizationId } from './auth-input.js';
import {
  ABSOLUTE_LIFETIME_MS,
  type AuthConfig,
  CHALLENGE_LIFETIME_MS,
  csrfToken,
  digestToken,
  formatCookie,
  generateToken,
  hasAllowedOrigin,
  matchesCsrf,
  nextIdleExpiry,
  readAuthConfig,
  readCookie,
} from './auth-security.js';
import { AttemptWindow } from './auth-throttle.js';
import { verifyPassword } from './password.js';

const LOGIN_WINDOW_MS = 15 * 60 * 1_000;
const PASSWORD_CHECK_LIMIT = 4;
const userFields = { id: true, email: true, displayName: true } as const;

interface PublicUser {
  id: string;
  email: string;
  displayName: string;
}

export interface SessionContext {
  id: string;
  userId: string;
  user: PublicUser;
  activeOrganizationId: string | null;
  expiresAt: Date;
}

interface SessionResponse {
  user: PublicUser;
  activeOrganizationId: string | null;
  csrfToken: string;
}

type MutationScope = 'challenge' | 'session';

function activeSession(now: Date) {
  return { revokedAt: null, expiresAt: { gt: now }, idleExpiresAt: { gt: now } } as const;
}

function sessionResponse(user: PublicUser, activeOrganizationId: string | null, token: string): SessionResponse {
  return { user, activeOrganizationId, csrfToken: csrfToken(token, 'session') };
}

function clientAddress(request: IncomingMessage): string {
  return request.socket.remoteAddress ?? 'unknown';
}

function tooManyAttempts(): HttpException {
  return new HttpException('Too many authentication attempts.', HttpStatus.TOO_MANY_REQUESTS);
}

@Injectable()
export class AuthService {
  private readonly config = readAuthConfig(process.env);
  private readonly logger = new Logger(AuthService.name);
  private readonly challengeByClient = new AttemptWindow(60, 60 * 1_000);
  private readonly loginByClient = new AttemptWindow(30, LOGIN_WINDOW_MS);
  private readonly loginByEmail = new AttemptWindow(10, LOGIN_WINDOW_MS);
  private activePasswordChecks = 0;

  async beginLogin(request: IncomingMessage): Promise<{ csrfToken: string; cookie: string }> {
    const config = this.requireConfig();
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite === 'cross-site' || fetchSite === 'same-site'
      || (request.headers.origin !== undefined && !hasAllowedOrigin(request.headers, config.origin))) {
      throw new ForbiddenException('Cross-site authentication request.');
    }
    if (!this.challengeByClient.tryTake(clientAddress(request))) throw tooManyAttempts();

    const now = new Date();
    const token = generateToken();
    const previous = readCookie(request.headers.cookie, config.challengeCookie);
    await this.storage(() => this.database.getClient().$transaction(async tx => {
      await tx.authChallenge.deleteMany({
        where: {
          OR: [
            { expiresAt: { lte: now } },
            ...(previous ? [{ tokenDigest: digestToken(previous) }] : []),
          ],
        },
      });
      await tx.authChallenge.create({
        data: {
          tokenDigest: digestToken(token),
          expiresAt: new Date(now.getTime() + CHALLENGE_LIFETIME_MS),
        },
      });
    }));

    return {
      csrfToken: csrfToken(token, 'challenge'),
      cookie: formatCookie(config, config.challengeCookie, token, CHALLENGE_LIFETIME_MS),
    };
  }

  async login(request: IncomingMessage, input: unknown): Promise<{ session: SessionResponse; cookies: string[] }> {
    const config = this.requireConfig();
    const challenge = this.mutationToken(request, 'challenge');
    const { email, password } = readCredentials(input);
    if (this.activePasswordChecks >= PASSWORD_CHECK_LIMIT
      || !this.loginByClient.tryTake(clientAddress(request))) {
      throw tooManyAttempts();
    }

    this.activePasswordChecks += 1;
    try {
      return await this.storage(async () => {
        const database = this.database.getClient();
        const consumed = await database.authChallenge.deleteMany({
          where: { tokenDigest: digestToken(challenge), expiresAt: { gt: new Date() } },
        });
        if (!consumed.count) throw new ForbiddenException('Authentication challenge expired or already used.');
        if (!this.loginByEmail.tryTake(email)) throw tooManyAttempts();

        const user = await database.user.findUnique({
          where: { email },
          select: { ...userFields, passwordHash: true },
        });
        const valid = await verifyPassword(password, user?.passwordHash);
        if (!user || !valid) {
          this.logger.warn('Login credentials rejected.');
          throw new UnauthorizedException('Invalid credentials.');
        }

        const now = new Date();
        const expiresAt = new Date(now.getTime() + ABSOLUTE_LIFETIME_MS);
        const token = generateToken();
        const previous = readCookie(request.headers.cookie, config.sessionCookie);
        await database.$transaction(async tx => {
          if (previous) {
            await tx.session.updateMany({
              where: { tokenDigest: digestToken(previous), revokedAt: null },
              data: { revokedAt: now },
            });
          }
          await tx.session.create({
            data: {
              userId: user.id,
              tokenDigest: digestToken(token),
              lastSeenAt: now,
              idleExpiresAt: nextIdleExpiry(now, expiresAt),
              expiresAt,
            },
          });
          await tx.auditEvent.createMany({ data: { kind: 'LOGIN', userId: user.id } });
        });

        const publicUser = { id: user.id, email: user.email, displayName: user.displayName };
        return {
          session: sessionResponse(publicUser, null, token),
          cookies: [
            formatCookie(config, config.sessionCookie, token, ABSOLUTE_LIFETIME_MS),
            formatCookie(config, config.challengeCookie, '', 0),
          ],
        };
      });
    } finally {
      this.activePasswordChecks -= 1;
    }
  }

  async getSession(request: IncomingMessage): Promise<SessionResponse> {
    const token = this.sessionToken(request);
    const session = await this.readAndTouch(token);
    return sessionResponse(session.user, session.activeOrganizationId, token);
  }

  async requireSession(request: IncomingMessage): Promise<SessionContext> {
    return this.readAndTouch(this.sessionToken(request));
  }

  async requireMutation(request: IncomingMessage): Promise<SessionContext> {
    return this.readAndTouch(this.mutationToken(request, 'session'));
  }

  async logout(request: IncomingMessage): Promise<string> {
    const config = this.requireConfig();
    const session = await this.requireMutation(request);
    await this.storage(() => this.database.getClient().$transaction(async tx => {
      const now = new Date();
      const revoked = await tx.session.updateMany({
        where: { id: session.id, ...activeSession(now) },
        data: { revokedAt: now },
      });
      if (!revoked.count) throw new UnauthorizedException('Session unavailable.');
      await tx.auditEvent.createMany({
        data: { kind: 'LOGOUT', userId: session.userId, organizationId: session.activeOrganizationId },
      });
    }));
    return formatCookie(config, config.sessionCookie, '', 0);
  }

  async selectOrganization(
    request: IncomingMessage,
    input: unknown,
  ): Promise<{ session: SessionResponse; cookie: string }> {
    const config = this.requireConfig();
    const organizationId = readOrganizationId(input);
    const current = await this.requireMutation(request);
    const token = generateToken();

    const remainingMs = await this.storage(() => this.database.getClient().$transaction(async tx => {
      const member = await tx.membership.findFirst({
        where: { userId: current.userId, organizationId, revokedAt: null },
        select: { userId: true },
      });
      if (!member) throw new NotFoundException('Organization unavailable.');

      const now = new Date();
      const revoked = await tx.session.updateMany({
        where: { id: current.id, ...activeSession(now) },
        data: { revokedAt: now },
      });
      if (!revoked.count) throw new UnauthorizedException('Session unavailable.');
      await tx.session.create({
        data: {
          userId: current.userId,
          tokenDigest: digestToken(token),
          activeOrganizationId: organizationId,
          lastSeenAt: now,
          idleExpiresAt: nextIdleExpiry(now, current.expiresAt),
          expiresAt: current.expiresAt,
        },
      });
      await tx.auditEvent.createMany({
        data: { kind: 'ORGANIZATION_SELECTED', userId: current.userId, organizationId },
      });
      return current.expiresAt.getTime() - now.getTime();
    }));

    return {
      session: sessionResponse(current.user, organizationId, token),
      cookie: formatCookie(config, config.sessionCookie, token, remainingMs),
    };
  }

  private sessionToken(request: IncomingMessage): string {
    const token = readCookie(request.headers.cookie, this.requireConfig().sessionCookie);
    if (!token) throw new UnauthorizedException('Session required.');
    return token;
  }

  private mutationToken(request: IncomingMessage, scope: MutationScope): string {
    const config = this.requireConfig();
    if (!hasAllowedOrigin(request.headers, config.origin)) {
      throw new ForbiddenException('Unrecognized request origin.');
    }
    const token = scope === 'session'
      ? this.sessionToken(request)
      : readCookie(request.headers.cookie, config.challengeCookie);
    if (!token || !matchesCsrf(request.headers['x-csrf-token'], token, scope)) {
      throw new ForbiddenException('A valid CSRF token is required.');
    }
    return token;
  }

  private async readAndTouch(token: string): Promise<SessionContext> {
    return this.storage(async () => {
      const database = this.database.getClient();
      const session = await database.session.findFirst({
        where: { tokenDigest: digestToken(token), ...activeSession(new Date()) },
        select: { id: true, userId: true, user: { select: userFields }, activeOrganizationId: true, expiresAt: true },
      });
      if (!session) throw new UnauthorizedException('Session unavailable.');

      let activeOrganizationId = session.activeOrganizationId;
      if (activeOrganizationId) {
        const membership = await database.membership.findFirst({
          where: { userId: session.userId, organizationId: activeOrganizationId, revokedAt: null },
          select: { userId: true },
        });
        if (!membership) activeOrganizationId = null;
      }

      const now = new Date();
      const touched = await database.session.updateMany({
        where: { id: session.id, ...activeSession(now), lastSeenAt: { lte: now } },
        data: {
          lastSeenAt: now,
          idleExpiresAt: nextIdleExpiry(now, session.expiresAt),
          ...(activeOrganizationId !== session.activeOrganizationId ? { activeOrganizationId } : {}),
        },
      });
      if (!touched.count) {
        // A newer request may already have renewed the idle deadline.
        const usable = await database.session.findFirst({
          where: { id: session.id, ...activeSession(new Date()) },
          select: { id: true },
        });
        if (!usable) throw new UnauthorizedException('Session unavailable.');
      }
      return { ...session, activeOrganizationId };
    });
  }

  private requireConfig(): AuthConfig {
    if (!this.config) throw new ServiceUnavailableException('Authentication requires a configured origin.');
    return this.config;
  }

  private async storage<T>(operation: () => T | Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error('Authentication storage or cryptography unavailable.');
      throw new ServiceUnavailableException('Authentication unavailable.');
    }
  }

  constructor(private readonly database: DatabaseService) {}
}
