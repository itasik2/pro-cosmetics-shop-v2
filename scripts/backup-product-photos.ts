// Run locally, using a read-only DATABASE_URL. No changes to the store.
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename, stat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";

type Ref={productId:string;sku:string|null;variantId:string|null;kind:"primary"|"gallery"|"variant";url:string};
type Saved={hash:string;bytes:number;format:string;etag?:string;lastModified?:string};
type Failure={url:string;reason:string;previous?:Saved};
const MAX=25*1024*1024;
const hosts=new Set(["ifmnriihzg3laiaz.public.blob.vercel-storage.com","res.cloudinary.com","www.procosmetics.kz"]);
const root=resolve(process.env.PHOTO_BACKUP_DIR||"");
const hash=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
function sourceUrl(raw:string){
 const u=new URL(raw,"https://www.procosmetics.kz");
 if(u.protocol!=="https:"||!hosts.has(u.hostname)||u.port||u.username||u.password)throw Error("unsupported_source");
 u.hash="";
 return u.toString();
}
async function atomic(file:string,data:Buffer|string){
 const tmp=file+"."+randomUUID()+".tmp";
 await writeFile(tmp,data,{flag:"wx",mode:0o600});
 await rename(tmp,file);
}
async function intact(saved:Saved|undefined):Promise<boolean>{
 if(!saved||!/^[a-f0-9]{64}$/.test(saved.hash)||!Number.isSafeInteger(saved.bytes)||saved.bytes<1||saved.bytes>MAX)return false;
 try{
 const p=join(root,"objects",saved.hash);if((await stat(p)).size!==saved.bytes)return false;
 return hash(await readFile(p))===saved.hash;
 }catch{return false;}
}
async function download(raw:string,previous:Saved|undefined):Promise<Saved>{
 const url=sourceUrl(raw);
 const verified=await intact(previous);
 const headers:Record<string,string>={};
 if(verified&&previous?.etag)headers["If-None-Match"]=previous.etag;
 if(verified&&previous?.lastModified)headers["If-Modified-Since"]=previous.lastModified;
 const res=await fetch(url,{headers,redirect:"error",signal:AbortSignal.timeout(25000)});
 if(res.status===304&&verified&&previous)return previous;
 if(!res.ok)throw Error("http_"+res.status);
 if(Number(res.headers.get("content-length"))>MAX||!res.body)throw Error("invalid_size");
 const reader=res.body.getReader();const chunks:Buffer[]=[];let bytes=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>MAX)throw Error("image_too_large");chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>undefined);}
 const data=Buffer.concat(chunks);
 const meta=await sharp(data,{limitInputPixels:40000000}).metadata();
 if(!meta.format||!["jpeg","png","webp","gif","avif","heif","svg","tiff"].includes(meta.format)||!meta.width||!meta.height)throw Error("invalid_image");
 const saved:Saved={hash:hash(data),bytes:data.length,format:meta.format};
 const etag=res.headers.get("etag"),modified=res.headers.get("last-modified");
 if(etag)saved.etag=etag;if(modified)saved.lastModified=modified;
 if(!await intact(saved))await atomic(join(root,"objects",saved.hash),data);
 return saved;
}
async function main(){
 if(!process.env.PHOTO_BACKUP_DIR||!process.env.DATABASE_URL)throw Error("Set PHOTO_BACKUP_DIR and read-only DATABASE_URL");
 await mkdir(join(root,"objects"),{recursive:true,mode:0o700});
 await mkdir(join(root,"snapshots"),{recursive:true,mode:0o700});
 const db=new PrismaClient();
 let refs:Ref[]=[];
 try{
 const products=await db.product.findMany({select:{id:true,supplierSku:true,image:true,variants:true,images:{select:{url:true}}}});
 for(const p of products){
 const add=(url:unknown,kind:Ref["kind"],variantId:string|null,sku:string|null)=>{
 if(typeof url==="string"&&url.trim())refs.push({productId:p.id,sku,variantId,kind,url:url.trim()});
 };
 add(p.image,"primary",null,p.supplierSku);
 for(const i of p.images)add(i.url,"gallery",null,p.supplierSku);
 if(Array.isArray(p.variants))for(const v of p.variants){
 if(!v||typeof v!=="object"||Array.isArray(v))continue;
 const id=typeof v.id==="string"?v.id:null;
 if(id)add(v.image,"variant",id,typeof v.sku==="string"?v.sku:p.supplierSku);
 }
 }
 }finally{await db.$disconnect();}
 const manifestPath=join(root,"latest.json");
 let prior:Record<string,Saved>={};
 try{
 const p=JSON.parse(await readFile(manifestPath,"utf8"));
 if(p.version!==1||!p.files||typeof p.files!=="object")throw Error("invalid_manifest");
 prior=p.files;
 }catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
 const urls=[...new Set(refs.map(r=>r.url))].sort();
 if(!urls.length)throw Error("No product image references found; backup not replaced");
 const saved:Record<string,Saved>=Object.create(null);
 const failures:Failure[]=[];
 let index=0;
 async function worker(){
 while(index<urls.length){
 const url=urls[index++];
 const previous=Object.prototype.hasOwnProperty.call(prior,url)?prior[url]:undefined;
 try{saved[url]=await download(url,previous);}
 catch(e){
 const ok=await intact(previous);
 if(ok&&previous)saved[url]=previous;
 failures.push({url,reason:e instanceof Error?e.message.slice(0,160):"download_failed",...(ok&&previous?{previous}:{})});
 }
 }
 }
 await Promise.all(Array.from({length:3},worker));
 const now=new Date().toISOString();
 const manifest={version:1,createdAt:now,refs,files:saved,failures};
 const data=JSON.stringify(manifest,null,2);
 await atomic(join(root,"snapshots",now.replace(/[:.]/g,"-")+"-"+randomUUID()+".json"),data);
 await atomic(manifestPath,data);
 console.log(JSON.stringify({references:refs.length,uniqueUrls:urls.length,saved:Object.keys(saved).length,failed:failures.length,complete:failures.length===0}));
 if(failures.length)process.exitCode=2;
}
main().catch(e=>{console.error("Backup failed:",e instanceof Error?e.message:"unknown error");process.exitCode=1;});
