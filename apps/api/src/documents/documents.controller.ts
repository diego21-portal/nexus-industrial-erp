import type { IncomingMessage, ServerResponse } from 'node:http';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, Req, Res, UseFilters } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { BusinessErrors } from '../validation/business-errors.js';
import { DocumentsService } from './documents.service.js';
import { readPdf, sendPdf } from './pdf.js';

@Controller('api/organizations/:organizationId/documents')
@UseFilters(BusinessErrors)
export class DocumentsController {
  constructor(private readonly auth: AuthService, private readonly documents: DocumentsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.documents.list(userId, organizationId, query);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.documents.create(userId, organizationId, body);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async detail(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) documentId: string, @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.documents.detail(userId, organizationId, documentId, query);
  }

  @Post(':id/revisions')
  @Header('Cache-Control', 'no-store')
  async upload(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) documentId: string, @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    await this.documents.authorizeUpload(userId, organizationId, documentId, query);
    const content = await readPdf(request);
    return this.documents.upload(userId, organizationId, documentId, query, content);
  }

  @Post(':id/revisions/:revisionId/approve')
  @Header('Cache-Control', 'no-store')
  async approve(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) documentId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.documents.approve(userId, organizationId, documentId, revisionId, body);
  }

  @Get(':id/revisions/:revisionId/file')
  async file(
    @Req() request: IncomingMessage, @Res() response: ServerResponse,
    @Param('organizationId', ParseUUIDPipe) organizationId: string, @Param('id', ParseUUIDPipe) documentId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    sendPdf(response, await this.documents.file(userId, organizationId, documentId, revisionId));
  }
}
