/**
 * Exportación real a CSV (compatible con Excel con BOM UTF-8) e impresión PDF corporativa.
 */
export function exportToExcelCSV(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
) {
  const escapeCell = (val: string | number | boolean | null | undefined) => {
    const str = val === null || val === undefined ? '' : String(val)
    if (/[",\n;]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }

  const csvLines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ]
  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
    type: 'text/csv;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function printDocumentHTML(title: string, bodyHtml: string) {
  const win = window.open('', '_blank', 'width=900,height=700')
  if (!win) return
  win.document.write(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #09090b; margin: 32px; font-size: 12px; }
    h1 { font-size: 18px; margin: 0 0 4px 0; letter-spacing: -0.02em; }
    h2 { font-size: 14px; margin: 18px 0 8px 0; border-bottom: 1px solid #e4e4e7; padding-bottom: 4px; }
    .meta { color: #71717a; font-size: 11px; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { border-bottom: 1px solid #e4e4e7; padding: 7px 8px; text-align: left; }
    th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #52525b; background: #fafafa; }
    .right { text-align: right; font-variant-numeric: tabular-nums; }
    .total-row { font-weight: 700; background: #f4f4f5; }
    .box { border: 1px solid #e4e4e7; padding: 12px; margin-top: 12px; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  ${bodyHtml}
  <script>window.onload = function(){ window.print(); }</script>
</body>
</html>`)
  win.document.close()
}
