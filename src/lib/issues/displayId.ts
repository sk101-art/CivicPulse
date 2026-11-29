/**
 * The "CP-1234" ID shown to staff and citizens: the last four digits of the internal id.
 * Every screen must use this one function so an issue has the same displayed ID everywhere
 * (the desk queue search matches on the same digits).
 */
export function formatDisplayId(id: string): string {
  if (id.startsWith("CP-")) return id;
  const digits = id.replace(/\D/g, "");
  if (digits.length >= 4) return `CP-${digits.slice(-4)}`;
  return `CP-${id.slice(0, 6).toUpperCase()}`;
}
