import { requireAdmin } from "@/lib/adminGuard";
import { prisma } from "@/lib/prisma";
import { normalizeVariants } from "@/lib/order";
import { measuredPackageSchema } from "@/lib/shipping/packageProfiles";
import { NextResponse } from "next/server";

export async function POST(req:Request){
 const forbidden=await requireAdmin();if(forbidden)return forbidden;
 if(req.headers.get("origin")!==new URL(req.url).origin)return NextResponse.json({error:"forbidden"},{status:403});
 const form=await req.formData();
 const q=String(form.get("q")??"").slice(0,100);
 const url=new URL("/admin/shipping-packages",req.url);
 if(q)url.searchParams.set("q",q);
 const finish=(ok:boolean)=>{url.searchParams.set(ok?"saved":"error","1");return NextResponse.redirect(url,303);};
 const productId=String(form.get("productId")??"");
 const variantKey=String(form.get("variantKey")??"");
 if(!productId||productId.length>100||variantKey.length>200)return finish(false);
 const values=Object.fromEntries(["weightGrams","lengthMm","widthMm","heightMm"].map(k=>[k,Number(form.get(k))]));
 const parsed=measuredPackageSchema.safeParse(values);if(!parsed.success)return finish(false);
 try{
 await prisma.$transaction(async tx=>{
 const p=await tx.product.findUnique({where:{id:productId},select:{variants:true,isPublished:true}});
 if(!p?.isPublished)throw new Error("missing");
 const variants=normalizeVariants(p.variants);
 if(variantKey?!variants.some(v=>v.id===variantKey):variants.length>0)throw new Error("missing_variant");
 await tx.productShippingPackage.upsert({where:{productId_variantKey:{productId,variantKey}},create:{productId,variantKey,...parsed.data},update:parsed.data});
 });
 return finish(true);
 }catch{return finish(false);}
}
