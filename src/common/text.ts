/** Comparação de nomes sem maiúsculas nem acentos ("Revisão" = "revisao"). */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Data de calendário AAAA-MM-DD no fuso do servidor. */
export function localDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(dateStr: string, n: number): string {
  const [y = 1970, m = 1, d = 1] = dateStr.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + n));
}

/** Data real no formato AAAA-MM-DD (rejeita 31/02). */
export function isCalendarDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y = 0, m = 0, d = 0] = v.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();
