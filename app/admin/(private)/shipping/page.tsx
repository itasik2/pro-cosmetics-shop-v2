"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import type { ShippingQuote, ShippingProviderCode } from "@/lib/shipping/provider";

const names: Record<ShippingProviderCode,string>={CDEK:"СДЭК",YANDEX:"Яндекс Доставка",QAZPOST:"Казпочта"};
const statusNames: Record<string,string>={ok:"Тарифы получены",not_configured:"Не настроено",not_supported:"Недоступно для маршрута или груза",unavailable:"Нет подтверждённого расчёта",manual:"Расчёт вручную"};
type Result={provider:ShippingProviderCode;status:string;quotes:ShippingQuote[]};
export default function ShippingPage(){
  const [results,setResults]=useState<Result[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    const input={countryCode:String(form.get("countryCode")),city:String(form.get("city")),address:String(form.get("address")),
      weightGrams:Number(form.get("weightGrams")),lengthMm:Number(form.get("lengthMm")),widthMm:Number(form.get("widthMm")),heightMm:Number(form.get("heightMm"))};
    setBusy(true);setError("");setResults([]);
    try{
      const response=await fetch("/admin/shipping-quotes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
      if(!response.ok)throw new Error("quote_failed");
      const body=await response.json();
      setResults(body.carriers);
    }catch{setError("Расчёт не получен. Проверьте параметры и доступность сервиса.");}
    finally{setBusy(false);}
  }
  const quotes=results.flatMap(r=>r.quotes).sort((a,b)=>a.priceKzt-b.priceKzt);
  return <section className="space-y-4 max-w-4xl">
    <h1 className="text-2xl font-bold">Сравнение доставки</h1>
    <p className="text-sm text-gray-600">Отправление из Павлодара. Введите фактический вес и размеры упаковки. Расчёт предварительный: не создаёт отправление и не изменяет заказы.</p>
    <form onSubmit={submit} className="border rounded-xl p-4 grid gap-3 sm:grid-cols-2">
      <label>Код страны (ISO)<input name="countryCode" defaultValue="KZ" required pattern="[A-Za-z]{2}" maxLength={2} className="block w-full border rounded p-2"/></label>
      <label>Город назначения<input name="city" defaultValue="Павлодар" required maxLength={100} className="block w-full border rounded p-2"/></label>
      <label className="sm:col-span-2">Улица и дом (для Яндекс Доставки в Павлодаре)<input name="address" maxLength={300} className="block w-full border rounded p-2"/></label>
      {([["weightGrams","Вес, г",1,30000],["lengthMm","Длина, мм",10,1200],["widthMm","Ширина, мм",10,1200],["heightMm","Высота, мм",10,1200]] as const).map(([name,label,min,max])=><label key={name}>{label}<input name={name} type="number" min={min} max={max} step={1} required className="block w-full border rounded p-2"/></label>)}
      <button disabled={busy} className="bg-black text-white rounded p-2 sm:col-span-2 disabled:opacity-50">{busy?"Расчёт…":"Сравнить тарифы"}</button>
    </form>
    {error&&<p role="alert">{error}</p>}
    {results.map(r=><p key={r.provider} className="text-sm">{names[r.provider]}: {statusNames[r.status]||"Неизвестно"}</p>)}
    {quotes.length>0&&<div className="space-y-2">{quotes.map((q,i)=><div key={q.provider+q.serviceCode+i} className="border rounded-xl p-3">
      <strong>{names[q.provider]} — {q.serviceName}</strong><p>{q.priceKzt.toLocaleString("ru-RU")} ₸</p>
      <p className="text-sm text-gray-600">{q.estimatedArrivalMinutes!=null?`ETA прибытия: ${q.estimatedArrivalMinutes} мин (не срок вручения)`:q.estimatedDaysMin!=null&&q.estimatedDaysMax!=null?`${q.estimatedDaysMin}–${q.estimatedDaysMax} дн.`:"Срок не подтверждён"}</p>
    </div>)}</div>}
    <p className="text-xs text-gray-500">Международная доставка требует проверки состава косметики, документов и условий перевозчика. Отправления и оплата здесь не выполняются.</p>
  </section>;
}
