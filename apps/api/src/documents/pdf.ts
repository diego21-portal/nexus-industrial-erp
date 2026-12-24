import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  BadRequestException, PayloadTooLargeException, RequestTimeoutException, UnsupportedMediaTypeException,
} from '@nestjs/common';

export const maximumPdfBytes = 2 * 1024 * 1024;
const uploadTimeoutMs = 15_000;

export function validatePdf(content: Uint8Array) {
  if (content.byteLength > maximumPdfBytes) throw new PayloadTooLargeException();
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  const header = bytes.subarray(0, 12).toString('latin1');
  const tail = bytes.subarray(-1024).toString('latin1');
  if (!/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n?|\n)/.test(header)
    || !/(?:\r|\n)%%EOF[\t\n\f\r ]*$/.test(tail)) {
    throw new BadRequestException('Elegí un archivo PDF con encabezado y final válidos.');
  }
}

export function readPdf(request: IncomingMessage): Promise<Buffer<ArrayBuffer>> {
  const type = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  const encoding = request.headers['content-encoding']?.toLowerCase();
  if (type !== 'application/pdf' || (encoding !== undefined && encoding !== 'identity')) {
    throw new UnsupportedMediaTypeException();
  }
  const expected = request.headers['content-length'];
  if (expected !== undefined && Number(expected) > maximumPdfBytes) throw new PayloadTooLargeException();
  if (request.destroyed || request.readableEnded) throw new BadRequestException('No se recibió el archivo completo.');

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    const deadline = setTimeout(() => fail(new RequestTimeoutException()), uploadTimeoutMs);

    function cleanup() {
      clearTimeout(deadline);
      request.off('data', data).off('end', end).off('close', close).off('error', close);
    }

    function fail(error: Error) {
      cleanup();
      request.pause();
      reject(error);
    }

    function data(chunk: Buffer) {
      length += chunk.length;
      if (length > maximumPdfBytes) return fail(new PayloadTooLargeException());
      chunks.push(chunk);
    }

    function end() {
      cleanup();
      if (expected !== undefined && length !== Number(expected)) {
        reject(new BadRequestException('No se recibió el archivo completo.'));
      } else {
        resolve(Buffer.concat(chunks, length));
      }
    }

    function close() {
      fail(new BadRequestException('No se recibió el archivo completo.'));
    }

    // Keep the socket alive long enough for Nest to return a structured error.
    // The exception filter closes the connection on timeout or size overflow.
    request.on('data', data).once('end', end).once('close', close).once('error', close);
  });
}

export function sendPdf(response: ServerResponse, file: { content: Uint8Array; number: number }) {
  response.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="plano-revision-' + file.number + '.pdf"',
    'Content-Length': file.content.byteLength,
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(file.content);
}
