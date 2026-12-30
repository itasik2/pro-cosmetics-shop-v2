// Stage byte-identical copies from a verified local backup. Never edits catalog rows.
import { readFile, writeFile, stat, rename } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { z } from "zod";
import sharp from "sharp";
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
const record=z.object({hash:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().min(1).max(25*1024*1024),format:z.string()});
const manifestSchema=z.object({version:z.literal(1),refs:z.array(z.object({productId:z.string(),sku:z.string().nullable(),variantId:z.string().nullable(),kind:z.enum(["primary","gallery","variant"]),url:z.string()})),files:z.record(record),failures:z.array(z.object({url:z.string(),reason:z.string()}))});
const formats:Record<string,{ext:string;mime:string}>={jpeg:{ext:"jpg",mime:"image/jpeg"},png:{ext:"png",mime:"image/png"},webp:{ext:"webp",mime:"image/webp"},gif:{ext:"gif",mime:"image/gif"},avif:{ext:"avif",mime:"image/avif"},tiff:{ext:"tiff",mime:"image/tiff"}};
function cloudinary(raw:string){try{const u=new URL(raw);return u.protocol==="https:"&&u.hostname==="res.cloudinary.com"&&!u.username&&!u.password&&!u.port;}catch{return false;}}
async function main(){
 const root=process.env.PHOTO_BACKUP_DIR;
 if(!root)throw Error("Set PHOTO_BACKUP_DIR");
 const upload=process.argv.includes("--stage");
 const host=process.env.PHOTO_MIGRATION_BLOB_HOST;
 if(upload&&(!process.env.BLOB_READ_WRITE_TOKEN||!host||!host.endsWith(".public.blob.vercel-storage.com")))throw Error("Set intended PHOTO_MIGRATION_BLOB_HOST and BLOB_READ_WRITE_TOKEN");
 const raw=await readFile(join(root,"latest.json"),"utf8");
 const manifest=manifestSchema.parse(JSON.parse(raw));
 const failedSources=new Set(manifest.failures.map(f=>f.url));
 if(upload&&manifest.failures.length)throw Error("Incomplete snapshot: audit only; run a complete backup before staging");
 const refs=manifest.refs.filter(r=>cloudinary(r.url));
 const urls=[...new Set(refs.map(r=>r.url))].sort();
 if(!urls.length)throw Error("No Cloudinary references in snapshot");
 const results:Array<{source:string;hash?:string;destination?:string;status:string}>=[];
 const staged=new Map<string,string>();
 for(const source of urls){
  try{
   if(failedSources.has(source))throw Error("source_not_verified_in_latest_snapshot");
   const f=Object.prototype.hasOwnProperty.call(manifest.files,source)?manifest.files[source]:undefined;
   if(!f)throw Error("missing_backup");
   const file=join(root,"objects",f.hash);
   if((await stat(file)).size!==f.bytes)throw Error("size_mismatch");
   const data=await readFile(file);
   if(digest(data)!==f.hash)throw Error("hash_mismatch");
   const m=await sharp(data,{limitInputPixels:40000000}).metadata();
   const format=m.format&&formats[m.format];
   if(!format||!m.width||!m.height)throw Error("unsupported_image");
   if(!upload){results.push({source,hash:f.hash,status:"verified_local"});continue;}
   let destination=staged.get(f.hash);
   if(!destination){
    const path="pro-cosmetics/products/migrated/"+f.hash+"."+format.ext;
    const candidate="https://"+host+"/"+path;
    async function verify(url:string){
     if(url!==candidate)throw Error("unexpected_blob_destination");
     const response=await fetch(url,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(25000)});
     if(response.status===404)return false;
     if(!response.ok||!response.body)throw Error("blob_verification_http_"+response.status);
     const reader=response.body.getReader();const chunks:Buffer[]=[];let size=0;
     try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>f!.bytes)throw Error("blob_size_mismatch");chunks.push(Buffer.from(value));}}
     finally{await reader.cancel().catch(()=>undefined);}
     if(size!==f!.bytes||digest(Buffer.concat(chunks))!==f!.hash)throw Error("blob_hash_mismatch");
     return true;
    }
    if(!await verify(candidate)){
     const blob=await put(path,data,{access:"public",addRandomSuffix:false,contentType:format.mime,cacheControlMaxAge:31536000});
     if(!await verify(blob.url))throw Error("blob_not_readable");
    }
    destination=candidate;staged.set(f.hash,destination);
   }
   results.push({source,hash:f.hash,destination,status:"verified_blob"});
  }catch(e){results.push({source,status:e instanceof Error?e.message.slice(0,140):"failed"});}
 }
 const report={version:1,createdAt:new Date().toISOString(),snapshotSha256:digest(Buffer.from(raw)),mode:upload?"stage":"audit",refs,results};
 const target=join(root,"cloudinary-retirement-"+randomUUID()+".json");
 await writeFile(target+".tmp",JSON.stringify(report,null,2),{flag:"wx",mode:0o600});await rename(target+".tmp",target);
 const passed=results.filter(r=>r.status===(upload?"verified_blob":"verified_local")).length;
 console.log(JSON.stringify({references:refs.length,uniqueUrls:urls.length,passed,failed:urls.length-passed,report:target}));
 if(passed!==urls.length)process.exitCode=2;
}
main().catch(e=>{console.error(e instanceof Error?e.message:"migration_failed");process.exitCode=1});
