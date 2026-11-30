/**
 * Masking helpers so emails, phone numbers, and push endpoints are never logged in plain text.
 */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 1) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

export function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "****";
  return `${trimmed.slice(0, 3)}******${trimmed.slice(-4)}`;
}

export function maskPushEndpoint(endpoint: string): string {
  try {
    const u = new URL(endpoint);
    const tail = u.pathname.slice(-6);
    return `${u.origin}/...${tail}`;
  } catch {
    return "https://***/***";
  }
}
