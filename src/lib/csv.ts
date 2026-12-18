// Keep user-supplied spreadsheet cells as text, including international phone numbers.
export function csvEscape(value: unknown): string {
  const raw = String(value ?? "");
  const text = typeof value === "string" && /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
  return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
