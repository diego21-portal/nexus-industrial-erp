import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { pageNumber, pageSize, text } from '../validation/input.js';
import type { Access } from './work-order-queries.js';
import { canAttachDocuments, conflict, visibleOrders } from './work-order-rules.js';

type Transaction = Prisma.TransactionClient;
const revisionFields = {
  id: true, documentId: true, number: true,
  document: { select: { code: true, name: true } },
} satisfies Prisma.DocumentRevisionSelect;

export const orderDocumentLimit = 20;

export function documentSummary(revision: Prisma.DocumentRevisionGetPayload<{ select: typeof revisionFields }>) {
  return {
    documentId: revision.documentId, revisionId: revision.id, code: revision.document.code,
    name: revision.document.name, number: revision.number,
  };
}

async function attachedIds(tx: Transaction, organizationId: string, orderId: string) {
  return tx.workOrderDocument.findMany({
    where: { organizationId, orderId }, select: { documentId: true },
  });
}

// The work order is already locked by the caller. Approval is immutable once set.
export async function prepareAttachment(tx: Transaction, organizationId: string, orderId: string, revisionId: string) {
  const revision = await tx.documentRevision.findFirst({
    where: { organizationId, id: revisionId }, select: { ...revisionFields, approvedAt: true },
  });
  if (!revision) throw new NotFoundException();
  if (!revision.approvedAt) conflict('DOCUMENT_NOT_APPROVED', 'Elegí una revisión aprobada.');
  const attached = await attachedIds(tx, organizationId, orderId);
  if (attached.some((entry) => entry.documentId === revision.documentId)) {
    conflict('DOCUMENT_ALREADY_ATTACHED', 'La orden ya tiene una revisión de ese plano.');
  }
  if (attached.length >= orderDocumentLimit) conflict('DOCUMENT_LIMIT', 'La orden admite hasta veinte planos.');
  return { documentId: revision.documentId, revisionId: revision.id, note: revision.document.code + ' · Revisión ' + revision.number };
}

export async function documentOptions(tx: Transaction, access: Access, orderId: string, query: Record<string, unknown>) {
  const { organizationId, actorUserId, permissions } = access;
  if (!canAttachDocuments(permissions)) throw new ForbiddenException();
  if (Object.keys(query).some((key) => !['page', 'search'].includes(key))) throw new BadRequestException('Filtro desconocido.');
  const page = pageNumber(query.page ?? '1');
  const search = query.search === undefined ? undefined : text(query.search, 'search', 120).replace(/[\\%_]/g, '\\$&');
  const order = await tx.workOrder.findFirst({
    where: { organizationId, id: orderId, ...visibleOrders(permissions, actorUserId) }, select: { id: true },
  });
  if (!order) throw new NotFoundException();
  const attached = await attachedIds(tx, organizationId, orderId);
  if (attached.length >= orderDocumentLimit) return { page, hasMore: false, documents: [] };
  const filter = search ? { contains: search, mode: 'insensitive' as const } : undefined;
  const rows = await tx.documentRevision.findMany({
    where: {
      organizationId, approvedAt: { not: null }, documentId: { notIn: attached.map(({ documentId }) => documentId) },
      ...(filter ? { document: { OR: [{ code: filter }, { name: filter }] } } : {}),
    },
    select: revisionFields, orderBy: [{ document: { code: 'asc' } }, { number: 'desc' }, { id: 'asc' }],
    skip: (page - 1) * pageSize, take: pageSize + 1,
  });
  return { page, hasMore: rows.length > pageSize, documents: rows.slice(0, pageSize).map(documentSummary) };
}

export async function attachedFile(tx: Transaction, access: Access, orderId: string, revisionId: string) {
  const { organizationId, actorUserId, permissions } = access;
  const record = await tx.workOrderDocument.findFirst({
    where: {
      organizationId, orderId, revisionId,
      order: { organizationId, ...visibleOrders(permissions, actorUserId) },
      revision: { approvedAt: { not: null } },
    },
    select: { revision: { select: { content: true, number: true } } },
  });
  if (!record) throw new NotFoundException();
  return record.revision;
}
