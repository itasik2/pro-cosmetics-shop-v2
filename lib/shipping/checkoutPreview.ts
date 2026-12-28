import { z } from "zod";
import { buildOrderFromCart } from "@/lib/order";
import { prisma } from "@/lib/prisma";
import { makeCartKey, parseCartKey } from "@/lib/cartStorage";
import { compareShipping } from "./quotes";
import { resolveMeasuredPackages } from "./packageProfiles";

export const checkoutPreviewInput = z.object({
  countryCode:z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  city:z.string().trim().min(2).max(100),
  address:z.string().trim().max(250).optional(),
  cart:z.array(z.object({id:z.string().min(1).max(200).regex(/^[^:\s]+(?::[^:\s]+)?$/),qty:z.number().int().min(1).max(50)}).strict()).min(1).max(50),
}).strict();

export function exactCart(requested:Array<{id:string;qty:number}>,actual:Array<{productId:string;variantId:string|null;qty:number}>){
  const expected=new Map<string,number>();
  for(const item of requested){
    const {productId,variantId}=parseCartKey(item.id);
    const key=makeCartKey(productId,variantId);
    if(expected.has(key))return false;
    expected.set(key,item.qty);
  }
  return actual.length===expected.size&&new Set(actual.map(x=>makeCartKey(x.productId,x.variantId))).size===actual.length&&actual.every(x=>expected.get(makeCartKey(x.productId,x.variantId))===x.qty);
}

export async function previewCheckoutShipping(input:z.infer<typeof checkoutPreviewInput>){
 const built=await buildOrderFromCart(input.cart);
 if(built.error||!exactCart(input.cart,built.items))return {status:"cart_changed" as const,quotes:[]};
 const profiles=await prisma.productShippingPackage.findMany({where:{productId:{in:[...new Set(built.items.map(i=>i.productId))]}}});
 const measured=resolveMeasuredPackages(built.items,profiles);
 if(measured.status!=="ready")return {status:"manual" as const,reason:measured.reason,quotes:[]};
 // Carrier adapters currently support one measured parcel only.
 if(measured.packages.length!==1)return {status:"manual" as const,reason:"multiple_parcels",quotes:[]};
 const carriers=await compareShipping({countryCode:input.countryCode,city:input.city,address:input.address,...measured.packages[0]});
 const quotes=carriers.flatMap(c=>c.quotes).sort((a,b)=>a.priceKzt-b.priceKzt);
 return {status:quotes.length?"estimated" as const:"manual" as const,quotes,carriers:carriers.map(c=>({provider:c.provider,status:c.status})),itemsTotalKzt:built.total};
}
