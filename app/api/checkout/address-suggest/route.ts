import { NextResponse } from "next/server";
import { z } from "zod";
import { getScopedEnv } from "@/lib/siteConfig";
import { checkRateLimit,getClientIp } from "@/lib/rateLimit";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const schema=z.object({city:z.string().trim().min(2).max(100),street:z.string().trim().min(3).max(120)}).strict();
const responseSchema=z.object({results:z.array(z.object({address:z.object({formatted_address:z.string().max(250),component:z.array(z.object({name:z.string().max(150),kind:z.array(z.string())}))}).optional()})).optional()});
export async function POST(req:Request){
 const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 const key=getScopedEnv("YANDEX_SUGGEST_API_KEY").trim();
 if(!key)return reply({suggestions:[]});
 if(req.headers.get("origin")!==new URL(req.url).origin || !req.headers.get("content-type")?.startsWith("application/json"))return reply({suggestions:[]},403);
 const ip=getClientIp(req);
 if(!ip)return reply({suggestions:[]},429);
 const [personal,global]=await Promise.all([checkRateLimit("address-suggest:"+ip,20,60000),checkRateLimit("address-suggest:global",100,60000)]);
 if(!personal.ok||!global.ok)return reply({suggestions:[]},429);
 if(Number(req.headers.get("content-length"))>2048)return reply({suggestions:[]},413);
 try{
 const raw=await req.text();if(raw.length>2048)return reply({suggestions:[]},413);
 const parsed=schema.safeParse(JSON.parse(raw));if(!parsed.success)return reply({suggestions:[]},400);
 const {city,street}=parsed.data;
 const url=new URL("https://suggest-maps.yandex.ru/v1/suggest");
 url.search=new URLSearchParams({apikey:key,text:"Казахстан, "+city+", "+street,countries:"kz",types:"street,house",print_address:"1",results:"6",lang:"ru",highlight:"0"}).toString();
 const res=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000)});
 if(!res.ok)return reply({suggestions:[]});
 const body=responseSchema.parse(await res.json());
 const suggestions=(body.results??[]).flatMap(r=>{
 const a=r.address;if(!a)return [];
 const find=(kind:string)=>a.component.filter(c=>c.kind.some(k=>k.toUpperCase()===kind)).map(c=>c.name);
 const cities=find("LOCALITY");if(cities.length!==1||cities[0].toLocaleLowerCase("ru")!==city.toLocaleLowerCase("ru"))return [];
 const parts=[...find("DISTRICT"),...find("STREET"),...find("HOUSE")];
 const value=parts.join(", ");return value.length>0&&value.length<=120?[{label:a.formatted_address,value}]:[];
 });
 return reply({suggestions});
 }catch{return reply({suggestions:[]});}
}
