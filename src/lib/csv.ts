export interface CsvColumn<T> { header: string; value: (row: T) => string | number | null | undefined }

export function toCsv<T>(rows: T[], cols: CsvColumn<T>[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [cols.map(c => esc(c.header)).join(',')]
  for (const r of rows) lines.push(cols.map(c => esc(c.value(r))).join(','))
  return '﻿' + lines.join('\r\n') // BOM so Excel reads ₹ and Indian-language text correctly
}

export function isNativeApp(): boolean {
  return Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.())
}

export async function downloadCsv<T>(filename: string, rows: T[], cols: CsvColumn<T>[]) {
  const csv = toCsv(rows, cols)
  const file = new File([csv], filename, { type: 'text/csv' })
  // Inside the Android app, the share sheet is the reliable way to save or send a file
  if (isNativeApp() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return } catch { /* fall back to download */ }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
