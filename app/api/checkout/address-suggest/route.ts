import { NextResponse } from "next/server";
import { z } from "zod";
import { getScopedEnv } from "@/lib/siteConfig";
import { checkRateLimit,getClientIp } from "@/lib/rateLimit";
import { prisma } from "@/lib/prisma";
import { addressKey } from "@/lib/addressDirectory";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const schema=z.object({city:z.string().trim().min(2).max(100),street:z.string().trim().min(3).max(120)}).strict();
export async function POST(req:Request){
 const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 if(getScopedEnv("ADDRESS_DIRECTORY_ENABLED").trim()!=="true")return reply({suggestions:[]});
 if(req.headers.get("origin")!==new URL(req.url).origin || !req.headers.get("content-type")?.startsWith("application/json"))return reply({suggestions:[]},403);
 if(Number(req.headers.get("content-length"))>2048)return reply({suggestions:[]},413);
 try{
 const raw=await req.text();if(raw.length>2048)return reply({suggestions:[]},413);
 const parsed=schema.safeParse(JSON.parse(raw));if(!parsed.success)return reply({suggestions:[]},400);
 const city=addressKey(parsed.data.city),prefix=addressKey(parsed.data.street);
 if(city.length<2||prefix.length<3)return reply({suggestions:[]});
 const ip=getClientIp(req);
 if(!ip)return reply({suggestions:[]},429);
 const [personal,global]=await Promise.all([checkRateLimit("address-suggest:"+ip,30,60000),checkRateLimit("address-suggest:global",300,60000)]);
 if(!personal.ok||!global.ok)return reply({suggestions:[]},429);
 const rows=await prisma.addressDirectoryEntry.findMany({where:{cityKey:city,addressKey:{startsWith:prefix}},orderBy:{addressKey:"asc"},take:8,select:{label:true}});
 return reply({suggestions:rows.map(row=>({label:parsed.data.city+", "+row.label,value:row.label}))});
 }catch{return reply({suggestions:[]});}
}
