import { z } from "zod";

export const measuredPackageSchema = z.object({
  weightGrams: z.number().int().min(1).max(30000),
  lengthMm: z.number().int().min(10).max(1200),
  widthMm: z.number().int().min(10).max(1200),
  heightMm: z.number().int().min(10).max(1200),
});
export type MeasuredPackage = z.infer<typeof measuredPackageSchema>;
type Line = {productId:string;variantId:string|null;qty:number};
type Profile = MeasuredPackage & {productId:string;variantKey:string};
export function packageKey(productId:string,variantKey:string){return JSON.stringify([productId,variantKey]);}
export function resolveMeasuredPackages(lines:Line[], profiles:Profile[]){
  const byKey=new Map(profiles.map(p=>[packageKey(p.productId,p.variantKey),p]));
  const missing: Array<{productId:string;variantId:string|null}>=[];
  const packages: MeasuredPackage[]=[];
  // Each measured unit is a separate parcel. Never invent dimensions for a combined carton.
  if(!lines.length || lines.some(l=>!Number.isSafeInteger(l.qty)||l.qty<1) ||
    lines.reduce((n,l)=>n+l.qty,0)>50) return {status:"manual" as const,reason:"parcel_limit" as const,packages:[],missing:[]};
  for(const l of lines){
    const profile=byKey.get(packageKey(l.productId,l.variantId??""));
    const parsed=measuredPackageSchema.safeParse(profile);
    if(!parsed.success){missing.push({productId:l.productId,variantId:l.variantId});continue;}
    for(let n=0;n<l.qty;n++)packages.push(parsed.data);
  }
  if(missing.length)return {status:"manual" as const,reason:"missing_profile" as const,packages:[],missing};
  return {status:"ready" as const,packages,missing:[]};
}
