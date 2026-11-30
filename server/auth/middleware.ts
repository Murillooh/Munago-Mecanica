import type { RequestHandler } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { UNASSIGNED_WORKSPACE, users, workspaceAccess, workspaces, type Permissions } from '../db/schema.js';
import type { DB } from '../db/client.js';
import { PROFILES, type Profile } from './profiles.js';
import { ApiError } from '../middleware/errorHandler.js';

export type Role = 'admin' | 'editor' | 'viewer';
export type AuthUser = typeof users.$inferSelect & {
  /** E-mail em BOOTSTRAP_ADMIN_EMAILS: admin geral, enxerga e administra todas as oficinas. */
  isSuperAdmin?: boolean;
  /** A Base ativa é uma oficina externa (sem Front): o mecânico faz a entrada e a entrega da moto. */
  externalBase?: boolean;
  /** Pessoa da própria mecânica parceira (não o CS da LocAgora que a atende): não autoriza as próprias OS. */
  partnerStaff?: boolean;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Oficina ativa da requisição. Toda query de dados operacionais filtra por ela. */
      workspaceId?: string;
    }
  }
}

/** Header com que o admin geral escolhe qual oficina está administrando. */
export const WORKSPACE_HEADER = 'x-workspace-id';

export const ROLE_PERMISSIONS: Record<Role, Permissions> = {
  admin:  { canManageInventory: true,  canPerformTransactions: true,  canManageOS: true,  canViewReports: true, canManageUsers: true,  canCheckin: true,  canApproveOS: true },
  editor: { canManageInventory: true,  canPerformTransactions: true,  canManageOS: true,  canViewReports: true, canManageUsers: false, canCheckin: true,  canApproveOS: false },
  viewer: { canManageInventory: false, canPerformTransactions: false, canManageOS: false, canViewReports: true, canManageUsers: false, canCheckin: false, canApproveOS: false },
};

export interface TokenClaims {
  sub: string;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  /** Foto do Google (login com Google). */
  picture?: unknown;
}

export interface TokenVerifier {
  verify(token: string): Promise<TokenClaims>;
}

const deny = (status: number, code: string, error: string) => ({ status, body: { error, code } });

/**
 * Valida o ID token (Firebase Auth) e carrega o perfil em `req.user` e a oficina em `req.workspaceId`.
 * No primeiro acesso: vincula usuário pré-cadastrado pelo e-mail (só se verificado) ou cria
 * uma oficina nova com o usuário como admin dela.
 */
export function authMiddleware(opts: { db: DB; verifier: TokenVerifier; bootstrapAdmins: string[] }): RequestHandler {
  const admins = new Set(opts.bootstrapAdmins.map((e) => e.trim().toLowerCase()).filter(Boolean));

  return async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) {
      const d = deny(401, 'UNAUTHENTICATED', 'Autenticação necessária.');
      return res.status(d.status).json(d.body);
    }

    let claims: TokenClaims;
    try {
      claims = await opts.verifier.verify(token);
    } catch {
      const d = deny(401, 'INVALID_TOKEN', 'Sessão inválida ou expirada.');
      return res.status(d.status).json(d.body);
    }

    const email = String(claims.email ?? '').trim().toLowerCase();
    const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
    const name = String(claims.name ?? '').trim() || 'Usuário';
    // E-mail/senha sem confirmar o e-mail não entra: senão alguém cadastraria o e-mail de outra pessoa
    // e ficaria na fila de aprovação (ou herdaria o cadastro feito pelo admin) como se fosse ela.
    if (!emailVerified) {
      const d = deny(403, 'EMAIL_NOT_VERIFIED', 'Confirme seu e-mail pelo link que enviamos antes de entrar.');
      return res.status(d.status).json(d.body);
    }

    try {
      // Fast-path: 99%+ das requisições são de usuário já cadastrado pelo próprio sub (evita BEGIN/COMMIT em toda chamada).
      const [fastUser] = await opts.db.select().from(users).where(eq(users.id, claims.sub));
      const result = fastUser
        ? { user: fastUser }
        : await opts.db.transaction(async (tx) => {
            const [bySub] = await tx.select().from(users).where(eq(users.id, claims.sub));
            if (bySub) return { user: bySub };

            const [byEmail] = email
              ? await tx.select().from(users).where(sql`lower(${users.email}) = ${email}`)
              : [];
            if (byEmail) {
              // Mesma pessoa por outro login (contas criadas pelo admin ganham id provisório,
              // ou usuário migrado): o id interno não muda, para não quebrar o histórico.
              return { user: byEmail };
            }

            // Admin geral: só o usuário, sem Base própria. Abre qualquer Base pelo seletor.
            if (emailVerified && admins.has(email)) {
              const [created] = await tx.insert(users).values({
                id: claims.sub, workspaceId: UNASSIGNED_WORKSPACE, email, name,
                role: 'admin', status: 'approved', permissions: ROLE_PERMISSIONS.admin,
              }).returning();
              return { user: created };
            }

            // Demais cadastros: aguardam um admin colocá-los numa oficina (rotas /signups).
            // Viewer, não admin: admin pendente passaria pelo requireLogin.
            const [created] = await tx.insert(users).values({
              id: claims.sub,
              workspaceId: UNASSIGNED_WORKSPACE,
              email,
              name,
              role: 'viewer',
              status: 'pending',
              permissions: ROLE_PERMISSIONS.viewer,
            }).returning();
            return { user: created };
          });

      // Foto do Google: grava quando chega uma nova (só https; login por senha não traz picture).
      const picture = typeof claims.picture === 'string' && claims.picture.startsWith('https://') ? claims.picture : null;
      if (picture && result.user.photoUrl !== picture) {
        await opts.db.update(users).set({ photoUrl: picture }).where(eq(users.id, result.user.id));
        result.user.photoUrl = picture;
      }
      const isSuperAdmin = emailVerified && admins.has(email);
      // Admin geral antigo (com Base própria): passa a ser só o usuário; a Base continua, sem ele.
      if (isSuperAdmin && result.user.workspaceId !== UNASSIGNED_WORKSPACE) {
        await opts.db.update(users).set({ workspaceId: UNASSIGNED_WORKSPACE, role: 'admin', status: 'approved' }).where(eq(users.id, result.user.id));
        result.user = { ...result.user, workspaceId: UNASSIGNED_WORKSPACE, role: 'admin', status: 'approved' };
      }
      req.user = { ...result.user, isSuperAdmin };
      req.workspaceId = result.user.workspaceId;

      // Admin geral opera em qualquer oficina; os demais, só nas liberadas para eles (ex.: CS nas externas).
      const requested = req.headers[WORKSPACE_HEADER];
      let resolvedExternal: boolean | undefined;
      if (typeof requested === 'string' && requested && requested !== req.workspaceId) {
        if (isSuperAdmin) {
          const [ws] = requested === UNASSIGNED_WORKSPACE
            ? []
            : await opts.db.select({ id: workspaces.id, external: workspaces.external }).from(workspaces).where(eq(workspaces.id, requested));
          if (!ws) return res.status(404).json({ error: 'Oficina não encontrada.', code: 'WORKSPACE_NOT_FOUND' });
          req.workspaceId = ws.id;
          resolvedExternal = ws.external;
        } else if (result.user.status === 'approved') {
          // Sem liberação (ou liberação retirada), o pedido é ignorado: continua na própria Base.
          const [granted] = await opts.db.select({ id: workspaceAccess.workspaceId }).from(workspaceAccess)
            .where(and(eq(workspaceAccess.userId, result.user.id), eq(workspaceAccess.workspaceId, requested)));
          if (granted) req.workspaceId = granted.id;
        }
      }
      if (resolvedExternal === undefined) {
        if (req.workspaceId === UNASSIGNED_WORKSPACE) {
          resolvedExternal = false;
        } else {
          const [active] = await opts.db.select({ external: workspaces.external }).from(workspaces).where(eq(workspaces.id, req.workspaceId));
          resolvedExternal = !!active?.external;
        }
      }
      req.user.externalBase = resolvedExternal;
      req.user.partnerStaff = resolvedExternal && req.workspaceId === result.user.workspaceId;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function effectivePermissions(u: Pick<AuthUser, 'role' | 'permissions' | 'isSuperAdmin' | 'externalBase' | 'partnerStaff'> & { profile?: string | null }): Permissions {
  if (u.isSuperAdmin) return ROLE_PERMISSIONS.admin;
  // Perfil manda; personalização salva por cima. Usuário antigo (sem perfil): cargo + o que foi salvo.
  const base = u.profile && u.profile in PROFILES ? PROFILES[u.profile as Profile].permissions : ROLE_PERMISSIONS[u.role];
  const p = u.role === 'admin' ? { ...ROLE_PERMISSIONS.admin } : { ...base, ...(u.permissions ?? {}) };
  // Oficina externa não tem Front: o mecânico faz a entrada e a entrega da moto.
  if (u.externalBase && p.canManageOS) p.canCheckin = true;
  // A autorização é do franqueado, registrada pelo CS da LocAgora: a mecânica não autoriza a própria OS
  // (a autorização é o que libera a saída de peça do estoque).
  if (u.partnerStaff) p.canApproveOS = false;
  return p;
}


/** Exige usuário aprovado (admin sempre passa) e, opcionalmente, uma permissão. Substitui firestore.rules. */
export function requirePermission(perm?: keyof Permissions): RequestHandler {
  return (req, res, next) => {
    const u = req.user;
    if (!u) return res.status(401).json({ error: 'Autenticação necessária.', code: 'UNAUTHENTICATED' });
    // Admin pendente passa (contas antigas), mas negado nunca: senão o "Negar acesso" não tirava o admin.
    if (!u.isSuperAdmin && (u.status === 'denied' || (u.role !== 'admin' && u.status !== 'approved'))) {
      return res.status(403).json({ error: 'Seu acesso ainda não foi aprovado.', code: 'NOT_APPROVED' });
    }
    if (perm && !effectivePermissions(u)[perm]) {
      return res.status(403).json({ error: 'Você não tem permissão para esta ação.', code: 'FORBIDDEN' });
    }
    next();
  };
}

export const requireAdmin: RequestHandler = (req, res, next) =>
  req.user?.isSuperAdmin || (req.user?.role === 'admin' && req.user.status !== 'denied')
    ? next()
    : res.status(403).json({ error: 'Apenas administradores.', code: 'ADMIN_ONLY' });

/**
 * Mecânica parceira (Base externa) só adiciona: não exclui nada e a peça só sai
 * do estoque pela OS da moto autorizada com o comprovante do franqueado. O admin geral não tem essa trava.
 */
export const isAddOnly = (u?: Pick<AuthUser, 'externalBase' | 'isSuperAdmin'>) => !!u?.externalBase && !u.isSuperAdmin;

export const ADD_ONLY_MESSAGE = 'Na mecânica parceira só é possível adicionar. Para corrigir, fale com a LocAgora.';

export function blockAddOnly(message = ADD_ONLY_MESSAGE): RequestHandler {
  return (req, res, next) => isAddOnly(req.user)
    ? res.status(403).json({ error: message, code: 'ADD_ONLY' })
    : next();
}

export const requireSuperAdmin: RequestHandler = (req, res, next) =>
  req.user?.isSuperAdmin
    ? next()
    : res.status(403).json({ error: 'Apenas o administrador geral.', code: 'SUPER_ADMIN_ONLY' });

/** Oficina ativa (definida pelo authMiddleware). Sem Base aberta (admin geral), as rotas de dados pedem uma. */
export const ws = (req: { workspaceId?: string }) => {
  if (!req.workspaceId) throw new Error('workspaceId ausente: rota montada antes do authMiddleware');
  if (req.workspaceId === UNASSIGNED_WORKSPACE) throw new ApiError(409, 'NO_WORKSPACE', 'Escolha uma Base no seletor para continuar.');
  return req.workspaceId;
};
