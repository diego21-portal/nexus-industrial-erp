import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';

export const maxPdfBytes = 2 * 1024 * 1024;
export type DrawingInput = { code: string; name: string };

export function documentPath(organizationId: string, documentId?: string) {
  const root = '/api/organizations/' + encodeURIComponent(organizationId) + '/documents';
  return documentId ? root + '/' + encodeURIComponent(documentId) : root;
}

function revisionPath(organizationId: string, documentId: string, revisionId?: string) {
  const root = documentPath(organizationId, documentId) + '/revisions';
  return revisionId ? root + '/' + encodeURIComponent(revisionId) : root;
}

export function revisionFilePath(organizationId: string, documentId: string, revisionId: string) {
  return revisionPath(organizationId, documentId, revisionId) + '/file';
}

function integer(value: unknown, maximum = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum) return malformed();
  return value;
}

function timestamp(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) return malformed();
  return value;
}

function drawing(value: unknown) {
  const row = record(value);
  return { id: nonemptyText(row.id), code: nonemptyText(row.code), name: nonemptyText(row.name) };
}

function revision(value: unknown) {
  const row = record(value);
  if (typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256)) return malformed();
  return {
    id: nonemptyText(row.id), number: integer(row.number), byteLength: integer(row.byteLength, maxPdfBytes),
    sha256: row.sha256, uploadedByUserId: nonemptyText(row.uploadedByUserId), createdAt: timestamp(row.createdAt),
    approvedAt: row.approvedAt === null ? null : timestamp(row.approvedAt),
  };
}

function pagination(row: Record<string, unknown>, expected: number) {
  if (typeof row.hasMore !== 'boolean' || integer(row.page) !== expected) return malformed();
  return { page: expected, hasMore: row.hasMore };
}

export type Drawing = ReturnType<typeof drawing>;
export type DrawingRevision = ReturnType<typeof revision>;
export type DrawingPage = { page: number; hasMore: boolean; documents: Drawing[] };
export type DrawingDetail = { document: Drawing; revisions: { page: number; hasMore: boolean; items: DrawingRevision[] } };
export type UploadIntent = { documentId: string; requestId: string; file: Blob };

export function createDocumentsApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);

  return {
    list(organizationId: string, filters: { page: number; search: string }, signal: AbortSignal) {
      const query = new URLSearchParams({ page: String(filters.page) });
      if (filters.search) query.set('search', filters.search);

      return request<DrawingPage>(documentPath(organizationId) + '?' + query, (value) => {
        const row = record(value);
        return { ...pagination(row, filters.page), documents: list(row.documents, drawing) };
      }, { signal });
    },
    detail(organizationId: string, id: string, page: number, signal: AbortSignal) {
      return request<DrawingDetail>(documentPath(organizationId, id) + '?page=' + page, (value) => {
        const row = record(value);
        const document = drawing(row.document);
        if (document.id !== id) return malformed();
        const revisions = record(row.revisions);
        return { document, revisions: { ...pagination(revisions, page), items: list(revisions.items, revision) } };
      }, { signal });
    },
    create(organizationId: string, input: DrawingInput, token: string, signal: AbortSignal) {
      return change(documentPath(organizationId), 'POST', input, token, drawing, signal);
    },
    upload(organizationId: string, intent: UploadIntent, token: string, signal: AbortSignal) {
      const query = new URLSearchParams({ requestId: intent.requestId });
      // Reuse the same CSRF, timeout and error handling as JSON requests, with a raw body.
      const upload = createApiRequest((url, options) => {
        const headers = new Headers(options?.headers);
        headers.set('Content-Type', 'application/pdf');
        return fetchRequest(url, { ...options, headers, body: intent.file });
      });
      return upload.change(revisionPath(organizationId, intent.documentId) + '?' + query,
        'POST', undefined, token, revision, signal);
    },
    approve(organizationId: string, documentId: string, revisionId: string, token: string, signal: AbortSignal) {
      return change(revisionPath(organizationId, documentId, revisionId) + '/approve', 'POST', {}, token, (value) => {
        const result = revision(value);
        if (result.id !== revisionId || !result.approvedAt) return malformed();
        return result;
      }, signal);
    },
  };
}

export const documentsApi = createDocumentsApi();
