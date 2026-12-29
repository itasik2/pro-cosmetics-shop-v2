export function nationalPhoneDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  return (digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits).slice(0,10);
}
export function formatNationalPhone(value: string): string {
  const d = nationalPhoneDigits(value);
  return [d.slice(0,3), d.slice(3,6), d.slice(6,8), d.slice(8,10)].filter(Boolean).join(" ");
}
export function normalizeCheckoutPhone(value: string): string | null {
  const raw=value.trim();
  if (!/^\+?[\d ()-]+$/.test(raw)) return null;
  const d=raw.replace(/\D/g,"");
  if(raw.startsWith("+")) return /^7\d{10}$/.test(d)? "+"+d:null;
  if(/^\d{10}$/.test(d)) return "+7"+d;
  if(/^[78]\d{10}$/.test(d)) return "+7"+d.slice(1);
  return null;
}
