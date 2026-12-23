import 'reflect-metadata';
import { Body, ConflictException, Controller, ForbiddenException, Get, Headers, Module, NotFoundException, Param, Post, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Prisma, PrismaClient, Role } from '@prisma/client';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';

const db = new PrismaClient();
const derive = promisify(scrypt);
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('hex');
const day = 86_400_000;
const managers: Role[] = ['OWNER', 'ADMIN'];
const writers: Role[] = [...managers, 'MEMBER'];
const credentials = z.object({
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  password: z.string().min(12).max(128),
});

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.message));
  return result.data;
}

async function user(authorization?: string) {
  if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
  const session = await db.session.findUnique({
    where: { tokenHash: digest(authorization.slice(7)) },
    include: { user: true },
  });
  if (!session || session.expiresAt <= new Date()) throw new UnauthorizedException();
  return session.user;
}

async function member(authorization: string, tenantId: string, roles?: Role[]) {
  const { id: userId } = await user(authorization);
  const membership = await db.membership.findUnique({ where: { tenantId_userId: { tenantId, userId } } });
  if (!membership || (roles && !roles.includes(membership.role))) throw new ForbiddenException();
  return membership;
}

async function session(userId: string) {
  const token = newToken();
  await db.session.create({ data: { userId, tokenHash: digest(token), expiresAt: new Date(Date.now() + day) } });
  return { token };
}

function uniqueConflict(error: unknown, message: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException(message);
  }
  throw error;
}

@Controller()
class Api {
  @Get('health')
  health() { return { status: 'ok' }; }

  @Post('auth/register')
  async register(@Body() body: unknown) {
    const { email, password } = parse(credentials, body);
    const salt = newToken();
    const key = (await derive(password, salt, 64)) as Buffer;
    const account = await db.user.create({ data: { email, password: salt + ':' + key.toString('hex') } })
      .catch(error => uniqueConflict(error, 'Email already registered'));
    return session(account.id);
  }

  @Post('auth/login')
  async login(@Body() body: unknown) {
    const { email, password } = parse(credentials, body);
    const account = await db.user.findUnique({ where: { email } });
    const [salt, key] = account?.password.split(':') ?? ['0'.repeat(64), '0'.repeat(128)];
    const candidate = (await derive(password, salt, 64)) as Buffer;
    if (!timingSafeEqual(candidate, Buffer.from(key, 'hex')) || !account) throw new UnauthorizedException();
    return session(account.id);
  }

  @Post('auth/logout')
  async logout(@Headers('authorization') auth: string) {
    await user(auth);
    await db.session.deleteMany({ where: { tokenHash: digest(auth.slice(7)) } });
    return { status: 'signed out' };
  }

  @Get('plans')
  plans() { return db.plan.findMany({ orderBy: { priceCents: 'asc' } }); }

  @Get('tenants')
  async tenants(@Headers('authorization') auth: string) {
    const account = await user(auth);
    return db.membership.findMany({ where: { userId: account.id }, select: { role: true, tenant: true } });
  }

  @Post('tenants')
  async createTenant(@Headers('authorization') auth: string, @Body() body: unknown) {
    const account = await user(auth);
    const { name, slug } = parse(z.object({
      name: z.string().trim().min(1).max(80),
      slug: z.string().min(2).max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    }), body);
    return db.tenant.create({ data: {
      name, slug, members: { create: { userId: account.id, role: 'OWNER' } },
      auditLogs: { create: { actorId: account.id, action: 'tenant.created', target: slug } },
    } }).catch(error => uniqueConflict(error, 'Organization slug already in use'));
  }

  @Get('tenants/:id')
  async tenant(@Headers('authorization') auth: string, @Param('id') id: string) {
    const { role } = await member(auth, id);
    const [tenant, usage, invoices, audit] = await db.$transaction([
      db.tenant.findUniqueOrThrow({ where: { id }, include: { subscription: { include: { plan: true } } } }),
      db.usageEvent.groupBy({ by: ['metric'], where: { tenantId: id }, orderBy: { metric: 'asc' }, _sum: { quantity: true } }),
      db.invoice.findMany({ where: { tenantId: id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      db.auditLog.findMany({ where: { tenantId: id }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    return { ...tenant, role, usage, invoices, audit };
  }

  @Post('tenants/:id/invites')
  async invite(@Headers('authorization') auth: string, @Param('id') tenantId: string, @Body() body: unknown) {
    const { userId } = await member(auth, tenantId, managers);
    const { email, role } = parse(z.object({
      email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
      role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']),
    }), body);
    const token = newToken();
    await db.$transaction([
      db.invite.create({ data: { tenantId, email, role, tokenHash: digest(token), expiresAt: new Date(Date.now() + day) } }),
      db.auditLog.create({ data: { tenantId, actorId: userId, action: 'invite.created', target: email } }),
    ]);
    return { token };
  }

  @Post('invites/accept')
  async accept(@Headers('authorization') auth: string, @Body() body: unknown) {
    const account = await user(auth);
    const { token } = parse(z.object({ token: z.string().length(64) }), body);
    return db.$transaction(async tx => {
      const tokenHash = digest(token);
      const invite = await tx.invite.findUnique({ where: { tokenHash } });
      if (!invite || invite.email !== account.email || invite.expiresAt <= new Date()) throw new NotFoundException();
      const consumed = await tx.invite.deleteMany({ where: { tokenHash } });
      if (!consumed.count) throw new NotFoundException();
      const { tenantId, role } = invite;
      await tx.membership.upsert({
        where: { tenantId_userId: { tenantId, userId: account.id } },
        create: { tenantId, userId: account.id, role },
        update: {},
      });
      await tx.auditLog.create({ data: { tenantId, actorId: account.id, action: 'invite.accepted', target: account.id } });
      return { tenantId };
    });
  }

  @Post('tenants/:id/subscriptions')
  async subscribe(@Headers('authorization') auth: string, @Param('id') tenantId: string, @Body() body: unknown) {
    const { userId } = await member(auth, tenantId, managers);
    const { planId } = parse(z.object({ planId: z.string().max(60) }), body);
    const plan = await db.plan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    const start = new Date();
    return db.$transaction(async tx => {
      const subscription = await tx.subscription.create({ data: {
        tenantId, planId, status: 'ACTIVE', currentPeriodStart: start,
        currentPeriodEnd: new Date(start.getTime() + 30 * day),
      } });
      await tx.invoice.create({ data: { tenantId, subscriptionId: subscription.id, amountCents: plan.priceCents } });
      await tx.auditLog.create({ data: { tenantId, actorId: userId, action: 'subscription.created', target: subscription.id } });
      return subscription;
    }).catch(error => uniqueConflict(error, 'Subscription already exists'));
  }

  @Post('tenants/:id/subscriptions/:subId/cancel')
  async cancel(@Headers('authorization') auth: string, @Param('id') tenantId: string, @Param('subId') id: string) {
    const { userId } = await member(auth, tenantId, managers);
    return db.$transaction(async tx => {
      const subscription = await tx.subscription.findFirst({ where: { id, tenantId } });
      if (!subscription) throw new NotFoundException();
      const changed = await tx.subscription.updateMany({
        where: { id, tenantId, status: { not: 'CANCELED' } }, data: { status: 'CANCELED' },
      });
      if (changed.count) {
        await tx.auditLog.create({ data: { tenantId, actorId: userId, action: 'subscription.canceled', target: id } });
      }
      return { id, status: 'CANCELED' };
    });
  }

  @Post('tenants/:id/usage')
  async record(@Headers('authorization') auth: string, @Param('id') tenantId: string, @Body() body: unknown) {
    await member(auth, tenantId, writers);
    const payload = parse(z.object({
      metric: z.enum(['api_calls', 'seats']),
      quantity: z.number().int().min(1).max(1000000),
      idempotencyKey: z.string().min(1).max(100),
    }), body);
    const { idempotencyKey, metric, quantity } = payload;
    const where = { tenantId_idempotencyKey: { tenantId, idempotencyKey } };
    const event = await db.usageEvent.upsert({ where, create: { tenantId, ...payload }, update: {} })
      .catch(async error => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          return db.usageEvent.findUniqueOrThrow({ where });
        }
        throw error;
      });
    if (event.metric !== metric || event.quantity !== quantity) throw new ConflictException('Idempotency key already used');
    return event;
  }
}

@Module({ controllers: [Api] })
class App {}

async function bootstrap() {
  await db.$connect();
  await db.plan.createMany({
    data: [
      { id: 'plan_starter', name: 'Starter', priceCents: 1900, includedUses: 10000 },
      { id: 'plan_pro', name: 'Pro', priceCents: 4900, includedUses: 100000 },
    ],
    skipDuplicates: true,
  });
  const app = await NestFactory.create(App);
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000' });
  await app.listen(Number(process.env.PORT ?? 4000), '127.0.0.1');
}

void bootstrap().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
