import { Router } from 'express';
import { z } from 'zod';
import { and, asc, count, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { UNASSIGNED_WORKSPACE, accessRequests, users, workspaceAccess, workspaces } from '../db/schema.js';
import { PROFILES, PROFILE_IDS } from '../auth/profiles.js';
import { ROLE_PERMISSIONS, effectivePermissions, requirePermission, requireSuperAdmin, ws, type AuthUser, type Role } from '../auth/middleware.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { newId, type ApiDeps } from './deps.js';
import { ADMIN_SCOPE } from '../realtime/events.js';
import { mergeSettings } from './settings.js';

const role = z.enum(['admin', 'editor', 'viewer']);
const permissions = z.object({
  canManageInventory: z.boolean(),
  canManageOS: z.boolean(),
  canManageUsers: z.boolean(),
  canViewReports: z.boolean(),
  canPerformTransactions: z.boolean(),
  canCheckin: z.boolean().optional(),
  canApproveOS: z.boolean().optional(),
});
const profile = z.enum(PROFILE_IDS);

const newUserInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(1).max(100),
  role: role.optional(),
  permissions: permissions.optional(),
  profile: profile.optional(),
}).refine((v) => v.role || v.profile, { message: 'Informe o perfil.' });

const userPatch = z.object({
  name: z.string().trim().min(1).max(100),
  role,
  permissions,
  status: z.enum(['pending', 'approved', 'denied']),
  profile,
}).partial().strict();

/** Destino do cadastro: uma oficina existente OU uma mecânica nova (só o admin geral cria). */
/** Pedido do 1º acesso: entrar numa Base da empresa ou cadastrar a própria oficina (externa). */
const signupRequestInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('internal'), workspaceId: z.string().trim().min(1).max(100) }),
  z.object({ kind: z.literal('external'), workshopName: z.string().trim().min(2, 'Informe o nome da oficina.').max(100) }),
]);

const assignInput = z.object({
  workspaceId: z.string().trim().min(1).max(100).optional(),
  newWorkspaceName: z.string().trim().min(1).max(100).optional(),
  /** Mecânica nova criada como oficina externa (sem Front nem Estoque). */
  external: z.boolean().optional(),
  role,
  permissions: permissions.optional(),
}).strict().refine((v) => Boolean(v.workspaceId) !== Boolean(v.newWorkspaceName), {
  message: 'Escolha uma oficina ou dê nome a uma mecânica nova.',
});

/** Admin geral cria uma mecânica parceira (oficina externa) e, se quiser, já cadastra o dono dela. */
const newWorkshopInput = z.object({
  name: z.string().trim().min(2, 'Informe o nome da mecânica.').max(100),
  owner: z.object({
    email: z.string().trim().toLowerCase().email('E-mail do dono inválido.').max(200),
    name: z.string().trim().min(1, 'Informe o nome do dono.').max(100),
  }).optional(),
}).strict();

const accessRequestInput = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(200),
  workshopName: z.string().trim().min(1).max(200),
  phone: z.string().max(50).optional(),
  message: z.string().max(2000).optional(),
});

const withPermissions = (u: AuthUser) => ({ ...u, permissions: effectivePermissions(u) });

export function createUsersRouter({ db, bus }: ApiDeps) {
  const r = Router();

  const isAdmin = (u: AuthUser) => u.role === 'admin' || !!u.isSuperAdmin;

  /**
   * Cadastra já aprovado, dentro da oficina indicada. A conta de login a pessoa cria sozinha
   * (Google ou e-mail/senha) com este e-mail; no 1º acesso o sistema a acha pelo e-mail.
   */
  async function createUser(input: z.infer<typeof newUserInput>, actor: AuthUser, workspaceId: string) {
    // Com perfil, o cargo vem dele e as permissões ficam as do perfil.
    const role = input.profile ? PROFILES[input.profile].role : input.role!;
    if (role === 'admin' && !isAdmin(actor)) {
      throw new ApiError(403, 'ADMIN_ONLY', 'Apenas administradores podem criar outros administradores.');
    }
    const [existing] = await db.select({ id: users.id, status: users.status, workspaceId: users.workspaceId })
      .from(users).where(sql`lower(${users.email}) = ${input.email}`);
    // Removido ou recusado antes: o admin está trazendo a pessoa de volta, então o bloqueio sai.
    if (existing && existing.status === 'denied' && existing.workspaceId === UNASSIGNED_WORKSPACE) {
      await db.delete(users).where(eq(users.id, existing.id));
    } else if (existing) {
      // Um e-mail pertence a uma oficina só; a mensagem não revela qual.
      throw new ApiError(409, 'USER_EXISTS', 'Este e-mail já tem cadastro no sistema.');
    }


    const sub = newId();
    const [row] = await db.insert(users).values({
      id: sub,
      workspaceId,
      email: input.email,
      name: input.name,
      role,
      status: 'approved',
      profile: input.profile ?? null,
      permissions: input.profile ? null : input.permissions ?? ROLE_PERMISSIONS[role as Role],
    }).returning();
    bus.emitChange(workspaceId, 'users');
    return row;
  }

  // Sem requirePermission: usuário pendente precisa ler o próprio status.
  r.get('/me', asyncHandler(async (req, res) => {
    // Sem ws(): quem aguarda (ou o admin geral sem Base aberta) também lê o próprio perfil.
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, req.workspaceId!));
    res.json({ ...withPermissions(req.user!), isSuperAdmin: !!req.user!.isSuperAdmin, workspace: workspace ?? null });
  }));

  /** Oficinas visíveis: todas para o admin geral; a própria e as liberadas (CS) para os demais. */
  r.get('/workspaces', requirePermission(), asyncHandler(async (req, res) => {
    const granted = db.select({ id: workspaceAccess.workspaceId }).from(workspaceAccess).where(eq(workspaceAccess.userId, req.user!.id));
    const rows = await db.select({ id: workspaces.id, name: workspaces.name, external: workspaces.external, createdAt: workspaces.createdAt, userCount: count(users.id) })
      .from(workspaces)
      .leftJoin(users, eq(users.workspaceId, workspaces.id))
      .where(req.user!.isSuperAdmin
        ? ne(workspaces.id, UNASSIGNED_WORKSPACE)
        : or(eq(workspaces.id, req.user!.workspaceId), inArray(workspaces.id, granted)))
      .groupBy(workspaces.id)
      .orderBy(asc(workspaces.name));
    res.json(rows);
  }));

  const inWorkspace = (workspaceId: string, id: string) => and(eq(users.workspaceId, workspaceId), eq(users.id, id));

  r.get('/users', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    const rows = await db.select().from(users).where(eq(users.workspaceId, ws(req))).orderBy(asc(users.name));
    res.json(rows.map(withPermissions));
  }));

  r.post('/users', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    const row = await createUser(newUserInput.parse(req.body), req.user!, ws(req));
    res.status(201).json(withPermissions(row));
  }));

  r.patch('/users/:id', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    const patch = userPatch.parse(req.body);
    const actor = req.user!;
    const [target] = await db.select().from(users).where(inWorkspace(ws(req), req.params.id));
    if (!target) throw new ApiError(404, 'NOT_FOUND', 'Usuário não encontrado.');

    if (patch.profile) Object.assign(patch, { role: PROFILES[patch.profile].role });
    // Só admin mexe em admin ou promove a admin (evita escalada de privilégio).
    if (!isAdmin(actor) && (target.role === 'admin' || patch.role === 'admin')) {
      throw new ApiError(403, 'ADMIN_ONLY', 'Apenas administradores podem alterar administradores.');
    }
    if (target.id === actor.id && ((patch.role && patch.role !== target.role) || (patch.status && patch.status !== 'approved'))) {
      throw new ApiError(400, 'SELF_LOCKOUT', 'Você não pode alterar o próprio cargo ou status.');
    }
    // Quem gerencia usuários sem ser admin não aumenta as próprias permissões (admin já tem todas).
    if (target.id === actor.id && !isAdmin(actor) && (patch.permissions || (patch.profile && patch.profile !== target.profile))) {
      throw new ApiError(403, 'SELF_ESCALATION', 'Você não pode alterar as próprias permissões.');
    }

    const set: Partial<typeof users.$inferInsert> = { ...patch };
    // Trocar o perfil zera a personalização (vale o perfil novo); trocar só o cargo usa o padrão dele.
    if (patch.profile && !patch.permissions) set.permissions = null;
    else if (patch.role && !patch.permissions) set.permissions = ROLE_PERMISSIONS[patch.role];
    const [row] = await db.update(users).set(set).where(eq(users.id, target.id)).returning();
    bus.emitChange(ws(req), 'users');
    res.json(withPermissions(row));
  }));

  r.delete('/users/:id', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    const actor = req.user!;
    if (req.params.id === actor.id) throw new ApiError(400, 'SELF_LOCKOUT', 'Você não pode excluir a si mesmo.');
    const [target] = await db.select().from(users).where(inWorkspace(ws(req), req.params.id));
    if (!target) return res.status(204).end();
    if (target.role === 'admin' && !isAdmin(actor)) {
      throw new ApiError(403, 'ADMIN_ONLY', 'Apenas administradores podem excluir administradores.');
    }
    // Sai da oficina e fica como "removido" fora de qualquer lista. Sem esse registro, o próximo
    // login (ex.: Google) recriava a pessoa como pendente e ela voltava para a fila de aprovação.
    await db.update(users).set({
      workspaceId: UNASSIGNED_WORKSPACE, status: 'denied', role: 'viewer', profile: null, permissions: ROLE_PERMISSIONS.viewer,
    }).where(eq(users.id, target.id));
    bus.emitChange(ws(req), 'users');
    bus.emitChange(ADMIN_SCOPE, 'users');
    res.status(204).end();
  }));

  // ---- Cadastros aguardando oficina: só o admin geral (a fila tem nome e e-mail de todos) ----

  const pendingSignup = (id: string) =>
    and(eq(users.id, id), eq(users.workspaceId, UNASSIGNED_WORKSPACE), eq(users.status, 'pending'));

  // ---- 1º acesso: a própria pessoa diz onde quer entrar (sem requirePermission: ainda está pendente) ----

  /** Bases da empresa e mecânicas parceiras (external) em que a pessoa pode pedir para entrar. */
  r.get('/signup-options', asyncHandler(async (_req, res) => {
    res.json(await db.select({ id: workspaces.id, name: workspaces.name, external: workspaces.external }).from(workspaces)
      .where(ne(workspaces.id, UNASSIGNED_WORKSPACE))
      .orderBy(asc(workspaces.name)));
  }));

  r.post('/signup-request', asyncHandler(async (req, res) => {
    const input = signupRequestInput.parse(req.body);
    const me = req.user!;
    if (me.workspaceId !== UNASSIGNED_WORKSPACE || me.status !== 'pending') {
      throw new ApiError(409, 'NOT_PENDING', 'Seu acesso já foi analisado.');
    }
    // Base da empresa ou mecânica parceira: quem libera é o admin dela (o admin geral só acompanha a mecânica).
    if (input.kind === 'internal') {
      const [w] = await db.select({ id: workspaces.id }).from(workspaces)
        .where(and(eq(workspaces.id, input.workspaceId), ne(workspaces.id, UNASSIGNED_WORKSPACE)));
      if (!w) throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Base não encontrada.');
    }
    const [row] = await db.update(users).set(input.kind === 'internal'
      ? { requestedWorkspaceId: input.workspaceId, requestedWorkshopName: null }
      : { requestedWorkspaceId: null, requestedWorkshopName: input.workshopName })
      .where(eq(users.id, me.id)).returning();
    bus.emitChange(ADMIN_SCOPE, 'users');
    if (input.kind === 'internal') bus.emitChange(input.workspaceId, 'users');
    res.json(withPermissions({ ...row, isSuperAdmin: me.isSuperAdmin }));
  }));

  r.get('/signups', requireSuperAdmin, asyncHandler(async (_req, res) => {
    const rows = await db.select({
      id: users.id, name: users.name, email: users.email, createdAt: users.createdAt,
      requestedWorkspaceId: users.requestedWorkspaceId, requestedWorkshopName: users.requestedWorkshopName,
      requestedWorkspaceName: workspaces.name,
      requestedWorkspaceExternal: workspaces.external,
    })
      .from(users)
      .leftJoin(workspaces, eq(workspaces.id, users.requestedWorkspaceId))
      .where(and(eq(users.workspaceId, UNASSIGNED_WORKSPACE), eq(users.status, 'pending')))
      .orderBy(asc(users.createdAt));
    res.json(rows);
  }));

  /**
   * Coloca o cadastro numa oficina e aprova: em qualquer uma ou numa mecânica nova
   * (`newWorkspaceName`), da qual a pessoa vira admin.
   */
  r.post('/signups/:id/assign', requireSuperAdmin, asyncHandler(async (req, res) => {
    const input = assignInput.parse(req.body);
    if (input.workspaceId) {
      const [w] = input.workspaceId === UNASSIGNED_WORKSPACE
        ? []
        : await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, input.workspaceId));
      if (!w) throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Oficina não encontrada.');
    }

    const row = await db.transaction(async (tx) => {
      let workspaceId = input.workspaceId!;
      let targetRole: Role = input.role;
      if (input.newWorkspaceName) {
        workspaceId = newId();
        targetRole = 'admin';
        await tx.insert(workspaces).values({ id: workspaceId, name: input.newWorkspaceName, external: input.external ?? false });
      }
      const [updated] = await tx.update(users).set({
        workspaceId,
        role: targetRole,
        status: 'approved',
        requestedWorkspaceId: null,
        requestedWorkshopName: null,
        permissions: targetRole === input.role && input.permissions ? input.permissions : ROLE_PERMISSIONS[targetRole],
      }).where(pendingSignup(req.params.id)).returning();
      // Outro admin atendeu antes (ou não é um cadastro na fila): desfaz a oficina criada.
      if (!updated) throw new ApiError(409, 'ALREADY_ASSIGNED', 'Este cadastro já foi atendido.');
      return updated;
    });
    if (input.newWorkspaceName) await mergeSettings(db, row.workspaceId, { storeName: input.newWorkspaceName });
    bus.emitChange(row.workspaceId, 'users', 'workspaces');
    res.json(withPermissions(row));
  }));

  r.post('/signups/:id/reject', requireSuperAdmin, asyncHandler(async (req, res) => {
    const [row] = await db.update(users).set({ status: 'denied', requestedWorkspaceId: null }).where(pendingSignup(req.params.id)).returning();
    if (!row) throw new ApiError(409, 'ALREADY_ASSIGNED', 'Este cadastro já foi atendido.');
    bus.emitChange(ADMIN_SCOPE, 'users');
    res.json(withPermissions(row));
  }));

  // ---- Pedidos para entrar nesta Base: o admin dela (ou o admin geral) aprova ----

  const requestedHere = (req: { workspaceId?: string }, id?: string) => and(
    eq(users.workspaceId, UNASSIGNED_WORKSPACE), eq(users.status, 'pending'), eq(users.requestedWorkspaceId, ws(req)),
    ...(id ? [eq(users.id, id)] : []),
  );

  r.get('/base-signups', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    res.json(await db.select({ id: users.id, name: users.name, email: users.email, createdAt: users.createdAt })
      .from(users).where(requestedHere(req)).orderBy(asc(users.createdAt)));
  }));

  r.post('/base-signups/:id/approve', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    const { profile: p } = z.object({ profile }).parse(req.body);
    if (PROFILES[p].role === 'admin' && !isAdmin(req.user!)) {
      throw new ApiError(403, 'ADMIN_ONLY', 'Apenas administradores podem criar outros administradores.');
    }
    const [row] = await db.update(users).set({
      workspaceId: ws(req), role: PROFILES[p].role, profile: p, permissions: null, status: 'approved',
      requestedWorkspaceId: null, requestedWorkshopName: null,
    }).where(requestedHere(req, req.params.id)).returning();
    if (!row) throw new ApiError(409, 'ALREADY_ASSIGNED', 'Este pedido já foi atendido.');
    bus.emitChange(ws(req), 'users');
    bus.emitChange(ADMIN_SCOPE, 'users');
    res.json(withPermissions(row));
  }));

  r.post('/base-signups/:id/reject', requirePermission('canManageUsers'), asyncHandler(async (req, res) => {
    const [row] = await db.update(users).set({ status: 'denied', requestedWorkspaceId: null })
      .where(requestedHere(req, req.params.id)).returning();
    if (!row) throw new ApiError(409, 'ALREADY_ASSIGNED', 'Este pedido já foi atendido.');
    bus.emitChange(ws(req), 'users');
    bus.emitChange(ADMIN_SCOPE, 'users');
    res.json({ ok: true });
  }));

  // ---- Solicitações de acesso (formulário público): só o admin geral analisa ----

  r.get('/access-requests', requireSuperAdmin, asyncHandler(async (req, res) => {
    const status = z.enum(['pending', 'approved', 'rejected']).optional().parse(req.query.status);
    const q = db.select().from(accessRequests).orderBy(desc(accessRequests.timestamp));
    res.json(status ? await q.where(eq(accessRequests.status, status)) : await q);
  }));

  /**
   * Cria a mecânica (Base externa). Com `owner`, a pessoa entra como admin dela: no 1º login com esse
   * e-mail o sistema a reconhece. Trocar o admin depois é pela tela Usuários da mecânica.
   */
  r.post('/admin/workspaces', requireSuperAdmin, asyncHandler(async (req, res) => {
    const input = newWorkshopInput.parse(req.body);
    const workspaceId = newId();
    await db.insert(workspaces).values({ id: workspaceId, name: input.name, external: true });
    let owner = null;
    try {
      if (input.owner) owner = await createUser({ ...input.owner, profile: 'admin' }, req.user!, workspaceId);
      await mergeSettings(db, workspaceId, { storeName: input.name });
    } catch (e) {
      // E-mail já usado em outra Base: não deixa mecânica órfã.
      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
      throw e;
    }
    bus.emitChange(workspaceId, 'workspaces', 'users');
    res.status(201).json({ id: workspaceId, name: input.name, external: true, owner: owner && withPermissions(owner) });
  }));

  // Aprovar cria uma oficina nova (com o nome informado) e o solicitante como admin dela.
  r.post('/access-requests/:id/approve', requireSuperAdmin, asyncHandler(async (req, res) => {
    const [request] = await db.select().from(accessRequests).where(eq(accessRequests.id, req.params.id));
    if (!request) throw new ApiError(404, 'NOT_FOUND', 'Solicitação não encontrada.');
    if (request.status !== 'pending') throw new ApiError(409, 'ALREADY_HANDLED', 'Esta solicitação já foi analisada.');

    const workspaceId = newId();
    await db.insert(workspaces).values({ id: workspaceId, name: request.workshopName });
    let user;
    try {
      user = await createUser({ email: request.email, name: request.name, role: 'admin' }, req.user!, workspaceId);
    } catch (e) {
      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
      throw e;
    }
    bus.emitChange(workspaceId, 'workspaces');
    await db.update(accessRequests).set({ status: 'approved' }).where(eq(accessRequests.id, request.id));
    bus.emitChange(ADMIN_SCOPE, 'accessRequests');
    res.json({ user: withPermissions(user) });
  }));

  r.post('/access-requests/:id/reject', requireSuperAdmin, asyncHandler(async (req, res) => {
    const [row] = await db.update(accessRequests).set({ status: 'rejected' })
      .where(eq(accessRequests.id, req.params.id)).returning();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Solicitação não encontrada.');
    bus.emitChange(ADMIN_SCOPE, 'accessRequests');
    res.json(row);
  }));

  return r;
}

/** Rota pública (sem login): formulário "solicitar acesso" da tela de login. */
export function createPublicAccessRequestRouter({ db, bus }: Pick<ApiDeps, 'db' | 'bus'>) {
  const r = Router();
  r.post('/access-requests', asyncHandler(async (req, res) => {
    const data = accessRequestInput.parse(req.body);
    await db.insert(accessRequests).values({ id: newId(), ...data, status: 'pending' });
    bus.emitChange(ADMIN_SCOPE, 'accessRequests');
    // Não devolve o registro: rota pública.
    res.status(201).json({ ok: true });
  }));
  return r;
}
