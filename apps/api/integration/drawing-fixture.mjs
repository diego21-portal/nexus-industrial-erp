// A deterministic, one-page synthetic PDF for QA. No attachments or scripts.
export function drawingPdf(revision) {
  if (!Number.isInteger(revision) || revision < 1 || revision > 100) {
    throw new RangeError('Usá un número de revisión de prueba entre 1 y 100.');
  }
  const inset = 65 + revision;
  const drawing = [
    'BT /F1 20 Tf 54 730 Td (Nexus Industrial ERP) Tj',
    '0 -30 Td /F1 14 Tf (Plano sintetico - Rodamiento / Revision ' + revision + ') Tj ET',
    '0.2 0.3 0.4 RG 2 w 55 402 267 211 re S',
    inset + ' 425 ' + (221 - revision * 2) + ' 163 re S',
    '183 425 m 183 588 l S',
    '65 505 m 310 505 l S',
    'BT /F1 11 Tf 54 375 Td (Demostracion. Sin uso de fabricacion.) Tj ET',
  ].join('\n') + '\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + Buffer.byteLength(drawing) + ' >>\nstream\n' + drawing + 'endstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf);
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return offset;
  });
  const start = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n';
  for (const offset of offsets) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + (offsets.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(pdf, 'utf8');
}

if (import.meta.main) {
  process.stdout.write(drawingPdf(Number(process.argv[2] ?? '1')));
}
