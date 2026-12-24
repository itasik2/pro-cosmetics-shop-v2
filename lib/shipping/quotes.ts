import { z } from "zod";
import { getScopedEnv } from "@/lib/siteConfig";
import { isQazPostApiConfigured } from "./qazpost";
import type { ShippingQuote, ShippingProviderCode } from "./provider";

export const quoteInput = z.object({
  countryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  city: z.string().trim().min(2).max(100),
  address: z.string().trim().max(300).optional(),
  weightGrams: z.number().int().min(1).max(30000),
  lengthMm: z.number().int().min(10).max(1200),
  widthMm: z.number().int().min(10).max(1200),
  heightMm: z.number().int().min(10).max(1200),
}).strict();
export type QuoteInput = z.infer<typeof quoteInput>;
type CarrierResult = { provider: ShippingProviderCode; status: "ok" | "not_configured" | "not_supported" | "unavailable" | "manual"; quotes: ShippingQuote[] };
type Fetcher = typeof fetch;
const env = (key: string) => getScopedEnv(key).trim();
const cdekBase = "https://api.cdek.ru/v2";
const yandexBase = "https://b2b.taxi.yandex.net/b2b/cargo/integration/v2";
const requestOptions = { cache: "no-store" as const, redirect: "error" as const };
async function json(fetcher: Fetcher, url: string, init: RequestInit) {
  const response = await fetcher(url, { ...requestOptions, ...init, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("carrier_http_error");
  return response.json();
}
const tariffSchema = z.object({
  tariff_code: z.number().int().positive(), tariff_name: z.string().min(1).max(300),
  delivery_sum: z.number().finite().nonnegative().max(10000000),
  period_min: z.number().int().nonnegative().optional(),
  period_max: z.number().int().nonnegative().optional(),
  currency: z.union([z.literal(2), z.literal("KZT")]).optional(),
});
export function normalizeCdek(body: unknown): ShippingQuote[] {
  const parsed = z.object({ tariff_codes: z.array(z.unknown()).max(300) }).parse(body);
  return parsed.tariff_codes.flatMap(item => {
    const p = tariffSchema.safeParse(item);
    if (!p.success) return [];
    const v = p.data;
    if (v.period_min !== undefined && v.period_max !== undefined && v.period_min > v.period_max) return [];
    return [{ provider: "CDEK" as const, serviceCode: String(v.tariff_code), serviceName: v.tariff_name,
      priceKzt: Math.ceil(v.delivery_sum), estimatedDaysMin: v.period_min ?? null, estimatedDaysMax: v.period_max ?? null }];
  });
}
export function normalizeYandex(body: unknown): ShippingQuote[] {
  const v = z.object({
    price: z.string().regex(/^\d+(\.\d{1,4})?$/).transform(Number).pipe(z.number().finite().min(0).max(10000000)),
    currency_rules: z.object({ code: z.literal("KZT") }),
    eta: z.number().finite().nonnegative().optional(),
  }).parse(body);
  return [{ provider: "YANDEX", serviceCode: "express", serviceName: "Экспресс (предварительная оценка)",
    priceKzt: Math.ceil(v.price), estimatedArrivalMinutes: v.eta ?? null }];
}
const result = (provider: ShippingProviderCode, status: CarrierResult["status"], quotes: ShippingQuote[] = []): CarrierResult => ({provider,status,quotes});
async function cdek(input: QuoteInput, fetcher: Fetcher): Promise<CarrierResult> {
  const client_id = env("CDEK_CLIENT_ID"), client_secret = env("CDEK_CLIENT_SECRET");
  const fromCode = Number(env("CDEK_ORIGIN_CITY_CODE"));
  if (!client_id || !client_secret || !Number.isSafeInteger(fromCode) || fromCode <= 0) return result("CDEK","not_configured");
  try {
    const token = z.object({ access_token: z.string().min(1) }).parse(await json(fetcher,cdekBase+"/oauth/token",{
      method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({grant_type:"client_credentials",client_id,client_secret}),
    })).access_token;
    const headers = {Authorization:"Bearer "+token, "Content-Type":"application/json",Accept:"application/json"};
    const query = new URLSearchParams({country_codes:input.countryCode,city:input.city,size:"100"});
    const cities = z.array(z.object({code:z.number().int().positive(),city:z.string(),country_code:z.string()})).parse(
      await json(fetcher,cdekBase+"/location/cities?"+query,{headers}));
    const matches = [...new Set(cities.filter(c=>c.country_code===input.countryCode && c.city.trim().toLocaleLowerCase("ru")===input.city.toLocaleLowerCase("ru")).map(c=>c.code))];
    if(matches.length!==1) return result("CDEK","unavailable");
    const quotes = normalizeCdek(await json(fetcher,cdekBase+"/calculator/tarifflist",{
      method:"POST",headers,body:JSON.stringify({type:1,currency:2,lang:"rus",from_location:{code:fromCode},
        to_location:{code:matches[0]},packages:[{weight:input.weightGrams,length:Math.ceil(input.lengthMm/10),width:Math.ceil(input.widthMm/10),height:Math.ceil(input.heightMm/10)}]}),
    }));
    return result("CDEK",quotes.length?"ok":"unavailable",quotes);
  } catch { return result("CDEK","unavailable"); }
}
async function yandex(input: QuoteInput, fetcher: Fetcher): Promise<CarrierResult> {
  if(input.countryCode!=="KZ" || input.city.toLocaleLowerCase("ru")!=="павлодар") return result("YANDEX","not_supported");
  const token=env("YANDEX_DELIVERY_TOKEN"), origin=env("YANDEX_DELIVERY_ORIGIN_ADDRESS");
  if(!token||!origin) return result("YANDEX","not_configured");
  if(!input.address || input.weightGrams>20000 || input.lengthMm>1000 || input.widthMm>600 || input.heightMm>500) return result("YANDEX","not_supported");
  try {
    const quotes=normalizeYandex(await json(fetcher,yandexBase+"/check-price",{
      method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Accept-Language":"ru"},
      body:JSON.stringify({items:[{size:{length:input.lengthMm/1000,width:input.widthMm/1000,height:input.heightMm/1000},weight:input.weightGrams/1000,quantity:1,pickup_point:1,dropoff_point:2}],
        route_points:[{id:1,fullname:origin,city:"Павлодар",country:"Казахстан"},{id:2,fullname:"Казахстан, Павлодар, "+input.address,city:"Павлодар",country:"Казахстан"}],requirements:{taxi_class:"express"}}),
    }));
    return result("YANDEX","ok",quotes);
  }catch{return result("YANDEX","unavailable");}
}
export async function compareShipping(input: QuoteInput, fetcher: Fetcher = fetch): Promise<CarrierResult[]> {
  const valid=quoteInput.parse(input);
  const results=await Promise.all([cdek(valid,fetcher),yandex(valid,fetcher)]);
  return [...results,result("QAZPOST",isQazPostApiConfigured()?"manual":"not_configured")];
}
