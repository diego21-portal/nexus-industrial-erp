import { createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Prisma, type OrganizationPermission } from '../generated/prisma/client.js';
import { activePermissions } from '../organizations/membership-access.js';
import { pageSize } from '../validation/input.js';
import { documentInput, documentPage, emptyApproval, uploadKey } from './documents-input.js';
import { validatePdf } from './pdf.js';

type Transaction = Prisma.TransactionClient;
type Permission = Extract<OrganizationPermission, 'DOCUMENTS_READ' | 'DOCUMENTS_MANAGE' | 'DOCUMENTS_APPROVE'>;
type Scope = { organizationId: string; actorUserId: string; permissions: readonly OrganizationPermission[] };

const documentFields = { id: true, code: true, name: true } satisfies Prisma.DocumentSelect;
const revisionFields = {
  id: true, number: true, byteLength: true, sha256: true,
  uploadedByUserId: true, createdAt: true, approvedAt: true,
} satisfies Prisma.DocumentRevisionSelect;
type Revision = Prisma.DocumentRevisionGetPayload<{ select: typeof revisionFields }>;

function revisionResponse(revision: Revision) {
  return {
    ...revision, createdAt: revision.createdAt.toISOString(), approvedAt: revision.approvedAt?.toISOString() ?? null,
  };
}

function mayReadDrafts(permissions: Scope['permissions']) {
  return permissions.includes('DOCUMENTS_MANAGE') || permissions.includes('DOCUMENTS_APPROVE');
}

function pagination(page: number) {
  return { skip: (page - 1) * pageSize, take: pageSize + 1 };
}

function pageResult<T>(page: number, rows: T[]) {
  return { page, hasMore: rows.length > pageSize, items: rows.slice(0, pageSize) };
}

async function documentFor(tx: Transaction, organizationId: string, documentId: string) {
  const document = await tx.document.findUnique({
    where: { organizationId_id: { organizationId, id: documentId.toLowerCase() } }, select: documentFields,
  });
  if (!document) throw new NotFoundException();
  return document;
}

async function audit(tx: Transaction, { actorUserId, organizationId }: Scope, kind: string,
  documentId: string, documentRevisionId?: string,
) {
  await tx.auditEvent.createMany({
    data: { kind, userId: actorUserId, organizationId, documentId, documentRevisionId },
  });
}

async function lockDocument(tx: Transaction, organizationId: string, documentId: string) {
  // Only documents sharing this key serialize. The unique keys in PostgreSQL enforce the same invariants.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'nexus/documents/' + organizationId + '/' + documentId}, 0))`;
}

@Injectable()
export class DocumentsService {
  constructor(private readonly database: DatabaseService) {}

  list(actor: string, organization: string, query: Record<string, unknown>) {
    return this.withAccess(actor, organization, 'DOCUMENTS_READ', 'read', async (tx, { organizationId }) => {
      const { page, search } = documentPage(query, true);
      const contains = search ? { contains: search, mode: 'insensitive' as const } : undefined;
      const rows = await tx.document.findMany({
        where: { organizationId, OR: contains ? [{ code: contains }, { name: contains }] : undefined },
        select: documentFields, orderBy: [{ code: 'asc' }, { id: 'asc' }], ...pagination(page),
      });
      const result = pageResult(page, rows);
      return { page, hasMore: result.hasMore, documents: result.items };
    });
  }

  async create(actor: string, organization: string, body: unknown) {
    try {
      return await this.withAccess(actor, organization, 'DOCUMENTS_MANAGE', 'write', async (tx, scope) => {
        const document = await tx.document.create({
          data: { organizationId: scope.organizationId, ...documentInput(body) }, select: documentFields,
        });
        await audit(tx, scope, 'DOCUMENT_CREATED', document.id);
        return document;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'DOCUMENT_CODE_EXISTS', message: 'Ya existe un documento con ese código.' });
      }
      throw error;
    }
  }

  detail(actor: string, organization: string, documentId: string, query: Record<string, unknown>) {
    return this.withAccess(actor, organization, 'DOCUMENTS_READ', 'read', async (tx, { organizationId, permissions }) => {
      const { page } = documentPage(query);
      const document = await documentFor(tx, organizationId, documentId);
      const rows = await tx.documentRevision.findMany({
        where: {
          organizationId, documentId: document.id, approvedAt: mayReadDrafts(permissions) ? undefined : { not: null },
        },
        select: revisionFields, orderBy: { number: 'desc' }, ...pagination(page),
      });
      return { document, revisions: pageResult(page, rows.map(revisionResponse)) };
    });
  }

  authorizeUpload(actor: string, organization: string, documentId: string, query: unknown) {
    return this.withAccess(actor, organization, 'DOCUMENTS_MANAGE', 'read', async (tx, scope) => {
      await documentFor(tx, scope.organizationId, documentId);
      uploadKey(query);
    });
  }

  upload(actor: string, organization: string, documentId: string, query: unknown, content: Uint8Array<ArrayBuffer>) {
    // Read and hash a bounded buffer before taking write locks.
    const uploadRequestId = uploadKey(query);
    validatePdf(content);
    const sha256 = createHash('sha256').update(content).digest('hex');
    return this.withAccess(actor, organization, 'DOCUMENTS_MANAGE', 'write', async (tx, scope) => {
      const { organizationId, actorUserId } = scope;
      const document = await documentFor(tx, organizationId, documentId);
      await lockDocument(tx, organizationId, document.id);
      const key = { organizationId, documentId: document.id, uploadedByUserId: actorUserId, uploadRequestId };
      const previous = await tx.documentRevision.findUnique({
        where: { organizationId_documentId_uploadedByUserId_uploadRequestId: key }, select: revisionFields,
      });
      if (previous) {
        if (previous.sha256 !== sha256 || previous.byteLength !== content.byteLength) {
          throw new ConflictException({ code: 'REQUEST_REUSED', message: 'La clave corresponde a un archivo distinto.' });
        }
        return revisionResponse(previous);
      }
      const last = await tx.documentRevision.findFirst({
        where: { organizationId, documentId: document.id }, select: { number: true }, orderBy: { number: 'desc' },
      });
      const number = (last?.number ?? 0) + 1;
      if (number > 2_147_483_647) {
        throw new ConflictException({ code: 'DOCUMENT_REVISION_LIMIT', message: 'Se alcanzó el límite de revisiones del documento.' });
      }
      const revision = await tx.documentRevision.create({
        data: { ...key, content, byteLength: content.byteLength, sha256, number }, select: revisionFields,
      });
      await audit(tx, scope, 'DOCUMENT_REVISION_UPLOADED', document.id, revision.id);
      return revisionResponse(revision);
    });
  }

  approve(actor: string, organization: string, documentId: string, revisionId: string, body: unknown) {
    return this.withAccess(actor, organization, 'DOCUMENTS_APPROVE', 'write', async (tx, scope) => {
      emptyApproval(body);
      const { organizationId, actorUserId } = scope;
      const id = revisionId.toLowerCase();
      const docId = documentId.toLowerCase();
      await lockDocument(tx, organizationId, docId);
      const where = { organizationId_documentId_id: { organizationId, documentId: docId, id } };
      const revision = await tx.documentRevision.findUnique({ where, select: revisionFields });
      if (!revision) throw new NotFoundException();
      if (revision.uploadedByUserId === actorUserId) throw new ForbiddenException();
      if (revision.approvedAt) return revisionResponse(revision);

      const approved = await tx.$executeRaw`
        UPDATE document_revisions
        SET approved_by_user_id = ${actorUserId}::uuid, approved_at = GREATEST(clock_timestamp(), created_at)
        WHERE organization_id = ${organizationId}::uuid AND document_id = ${docId}::uuid
          AND id = ${id}::uuid AND approved_at IS NULL
      `;
      if (approved === 1) await audit(tx, scope, 'DOCUMENT_REVISION_APPROVED', docId, revision.id);
      return revisionResponse(await tx.documentRevision.findUniqueOrThrow({ where, select: revisionFields }));
    });
  }

  file(actor: string, organization: string, documentId: string, revisionId: string) {
    return this.withAccess(actor, organization, 'DOCUMENTS_READ', 'read', async (tx, { organizationId, permissions }) => {
      const revision = await tx.documentRevision.findFirst({
        where: {
          organizationId, documentId: documentId.toLowerCase(), id: revisionId.toLowerCase(),
          approvedAt: mayReadDrafts(permissions) ? undefined : { not: null },
        },
        select: { content: true, number: true },
      });
      if (!revision) throw new NotFoundException();
      return revision;
    });
  }

  private withAccess<T>(actorUserId: string, organization: string, permission: Permission, mode: 'read' | 'write',
    action: (tx: Transaction, scope: Scope) => Promise<T>,
  ) {
    const organizationId = organization.toLowerCase();
    return this.database.getClient().$transaction(async (tx) => {
      const permissions = await activePermissions(tx, organizationId, actorUserId, mode);
      if (!permissions) throw new NotFoundException();
      if (!permissions.includes(permission)) throw new ForbiddenException();
      return action(tx, { organizationId, actorUserId, permissions });
    }, { isolationLevel: mode === 'write' ? 'ReadCommitted' : 'RepeatableRead' });
  }
}
