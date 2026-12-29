// Run explicitly against a reviewed target database. No customer-derived data.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { addressKey } from "../lib/addressDirectory";
const schema=z.object({city:z.string().trim().min(2).max(100),street:z.string().trim().min(2).max(95),house:z.string().trim().max(24).optional()}).strict();
async function main(){
 const file=process.argv[2];if(!file)throw new Error("Usage: tsx scripts/import-address-directory.ts addresses.jsonl [--apply]");
 const apply=process.argv.includes("--apply");
 const db=new PrismaClient();
 let count=0;
 let pending=new Map<string,{cityKey:string;addressKey:string;label:string}>();
 async function flush(){
  if(apply&&pending.size)await db.addressDirectoryEntry.createMany({data:[...pending.values()],skipDuplicates:true});
  pending.clear();
 }
 try{
  for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
   if(!line.trim())continue;
   const row=schema.parse(JSON.parse(line));
   const cityKey=addressKey(row.city);
   for(const label of [row.street,...(row.house?[row.street+" "+row.house]:[])]){
    const key=addressKey(label);
    if(cityKey.length<2||key.length<2)continue;
    pending.set(JSON.stringify([cityKey,key]),{cityKey,addressKey:key,label});
   }
   count++;
   if(pending.size>=1000)await flush();
  }
  await flush();
  console.log(JSON.stringify({sourceRows:count,applied:apply}));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e instanceof Error?e.message:"import_failed");process.exitCode=1});
