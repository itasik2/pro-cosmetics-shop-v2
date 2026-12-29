import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";

const payloadSchema = z.object({
  version: z.literal(1),
  provider: z.enum(["CDEK", "YANDEX", "QAZPOST"]),
  serviceCode: z.string().min(1).max(80),
  priceKzt: z.number().int().min(0).max(10000000),
  contextHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.number().int().positive(),
}).strict();
type Payload = z.infer<typeof payloadSchema>;
export type QuoteContext = {
  countryCode: string; city: string; address: string;
  items: { productId: string; variantId: string | null; qty: number; unitPrice: number }[];
  packages: { weightGrams: number; lengthMm: number; widthMm: number; heightMm: number }[];
};
export function quoteContextHash(context: QuoteContext): string {
  const items = context.items.map(i => JSON.stringify([i.productId,i.variantId,i.qty,i.unitPrice])).sort();
  const packages = context.packages.map(p => JSON.stringify([p.weightGrams,p.lengthMm,p.widthMm,p.heightMm])).sort();
  return createHash("sha256").update(JSON.stringify([context.countryCode,context.city.trim(),context.address.trim(),items,packages])).digest("hex");
}
const TTL = 5 * 60 * 1000;
function mac(body: string, secret: string) {
  return createHmac("sha256", secret).update("shipping-quote-v1:"+body).digest();
}
export function signShippingQuote(quote: Pick<Payload,"provider"|"serviceCode"|"priceKzt">, context: QuoteContext, secret: string, now = Date.now()): string {
  if (Buffer.byteLength(secret) < 32) throw new Error("shipping_signing_key_missing");
  const payload = payloadSchema.parse({...quote,version:1,contextHash:quoteContextHash(context),expiresAt:now+TTL});
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return body+"."+mac(body,secret).toString("base64url");
}
export function verifyShippingQuote(token: string, context: QuoteContext, secret: string, now = Date.now()): Payload | null {
  if (Buffer.byteLength(secret)<32 || token.length>2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const [body,signature] = token.split(".");
    const actual = Buffer.from(signature,"base64url");
    const expected = mac(body,secret);
    if(actual.length!==expected.length || !timingSafeEqual(actual,expected)) return null;
    const payload = payloadSchema.parse(JSON.parse(Buffer.from(body,"base64url").toString("utf8")));
    if(payload.expiresAt<=now || payload.expiresAt>now+TTL || payload.contextHash!==quoteContextHash(context)) return null;
    return payload;
  } catch { return null; }
}
