import { prisma } from "@/lib/prisma";
import { normalizeVariants } from "@/lib/order";
import { packageKey } from "@/lib/shipping/packageProfiles";

export const dynamic = "force-dynamic";
export default async function Page({searchParams}:{searchParams:Promise<{q?:string;saved?:string;error?:string}>}){
 const params=await searchParams;
 const q=typeof params.q==="string"?params.q.trim().slice(0,100):"";
 const products=await prisma.product.findMany({
  where:{isPublished:true,...(q?{OR:[{name:{contains:q,mode:"insensitive" as const}},{supplierSku:{contains:q,mode:"insensitive" as const}}]}:{})},
  select:{id:true,name:true,supplierSku:true,variants:true,shippingPackages:true},
  orderBy:[{name:"asc"},{id:"asc"}],take:30,
 });
 return <section className="space-y-4">
 <h1 className="text-xl font-bold">Вес и габариты для доставки</h1>
 <p className="text-sm text-gray-600">Измеряйте единицу товара вместе с транспортной упаковкой. Для каждой фасовки — отдельные параметры. Незаполненные позиции не получают автоматический тариф. Показано до 30 товаров, используйте поиск.</p>
 <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Название или SKU" maxLength={100} className="border rounded-lg p-2 min-w-0 flex-1"/><button className="border rounded-lg p-2">Найти</button></form>
 {params.saved==="1"&&<p role="status">Сохранено.</p>}
 {params.error&&<p role="alert">Не удалось сохранить. Проверьте параметры и наличие товара.</p>}
 {products.map(p=>{
 const profiles=new Map(p.shippingPackages.map(v=>[packageKey(v.productId,v.variantKey),v]));
 const variants=normalizeVariants(p.variants);
 const rows=[{key:"",label:variants.length?"Основной товар (без варианта)":"Основной товар"},...variants.map(v=>({key:v.id,label:v.label+(v.sku?" · "+v.sku:"")}))];
 return <article key={p.id} className="rounded-xl border p-3 space-y-3"><h2 className="font-semibold">{p.name} {p.supplierSku&&<small>{p.supplierSku}</small>}</h2>
 {rows.map(row=>{
 const profile=profiles.get(packageKey(p.id,row.key));
 return <form key={row.key} action="/admin/shipping-packages/save" method="post" className="border-t pt-2 space-y-2">
 <input type="hidden" name="productId" value={p.id}/><input type="hidden" name="variantKey" value={row.key}/><input type="hidden" name="q" value={q}/>
 <p className="text-sm">{row.label} · {profile?"Измерено":"Нет данных"}</p>
 <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{([["weightGrams","Вес, г",1,30000],["lengthMm","Длина, мм",10,1200],["widthMm","Ширина, мм",10,1200],["heightMm","Высота, мм",10,1200]] as const).map(([field,label,min,max])=><label key={field} className="text-xs">{label}<input required name={field} type="number" min={min} max={max} step={1} defaultValue={profile?.[field]??""} className="w-full border rounded p-2"/></label>)}</div>
 <button className="border rounded-lg px-3 py-1 text-sm">Сохранить</button>
 </form>})}</article>})}
 </section>
}
