import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminGuard";
import { checkoutPreviewInput, previewCheckoutShipping } from "@/lib/shipping/checkoutPreview";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(req:Request){
 const forbidden=await requireAdmin();if(forbidden)return forbidden;
 const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 if(req.headers.get("origin")!==new URL(req.url).origin||!req.headers.get("content-type")?.startsWith("application/json"))return reply({error:"forbidden"},403);
 if(Number(req.headers.get("content-length"))>16000)return reply({error:"invalid_request"},413);
 const raw=await req.text();if(raw.length>16000)return reply({error:"invalid_request"},413);
 let body:unknown;try{body=JSON.parse(raw)}catch{return reply({error:"invalid_request"},400)}
 const parsed=checkoutPreviewInput.safeParse(body);if(!parsed.success)return reply({error:"invalid_request"},400);
 try{return reply(await previewCheckoutShipping(parsed.data))}catch{return reply({error:"preview_unavailable"},503)}
}
