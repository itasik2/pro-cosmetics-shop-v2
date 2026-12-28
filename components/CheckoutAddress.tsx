"use client";
import { useEffect,useState } from "react";
import { useUiText } from "@/components/LocaleProvider";
const cities=["Павлодар","Аксу","Экибастуз","Астана","Алматы","Шымкент","Караганда","Семей","Усть-Каменогорск","Костанай","Кокшетау","Петропавловск","Актобе","Атырау","Актау","Уральск","Тараз","Кызылорда","Туркестан","Талдыкорган","Жезказган"];
type Suggestion={label:string;value:string};
export default function CheckoutAddress({city,address,details,onCity,onAddress,onDetails,detectedCity,suggestEnabled}:{city:string;address:string;details:string;onCity:(v:string)=>void;onAddress:(v:string)=>void;onDetails:(v:string)=>void;detectedCity:string;suggestEnabled:boolean}){
 const t=useUiText();
 const [suggestions,setSuggestions]=useState<Suggestion[]>([]);
 const [searchEnabled,setSearchEnabled]=useState(false);
 const [picked,setPicked]=useState("");
 useEffect(()=>{
 setSuggestions([]);
 if(!suggestEnabled||!searchEnabled||city.trim().length<2||address.trim().length<3||address===picked)return;
 const controller=new AbortController();
 const timer=setTimeout(async()=>{
 try{
 const res=await fetch("/api/checkout/address-suggest",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({city,street:address}),signal:controller.signal});
 if(!res.ok)return;
 const data=await res.json();
 if(!controller.signal.aborted&&Array.isArray(data.suggestions))setSuggestions(data.suggestions);
 }catch{}
 },500);
 return()=>{clearTimeout(timer);controller.abort()};
 },[city,address,suggestEnabled,searchEnabled,picked]);
 return <div className="space-y-3">
 <label className="block space-y-1"><div className="text-sm text-gray-600">{t("Город / населённый пункт *")}</div>
 <input className="w-full border rounded-xl px-3 py-2" value={city} onChange={e=>{onCity(e.target.value);setPicked("");setSuggestions([])}} list="checkout-cities" autoComplete="address-level2" maxLength={100} placeholder={t("Введите город")}/>
 <datalist id="checkout-cities">{cities.map(c=><option key={c} value={c}/>)}</datalist></label>
 {detectedCity&&detectedCity!==city&&<button type="button" className="text-sm underline" onClick={()=>{onCity(detectedCity);setPicked("");setSuggestions([])}}>{t("Ваш город?")} {detectedCity}</button>}
 {suggestEnabled&&<label className="flex gap-2 items-start text-xs text-gray-600"><input type="checkbox" checked={searchEnabled} onChange={e=>setSearchEnabled(e.target.checked)}/>{t("Подсказывать улицу и дом через Яндекс Карты (город и поисковый запрос передаются Яндексу)")}</label>}
 <label className="block space-y-1"><div className="text-sm text-gray-600">{t("Улица, дом *")}</div>
 <input className="w-full border rounded-xl px-3 py-2" value={address} onChange={e=>{onAddress(e.target.value);setPicked("");setSuggestions([])}} autoComplete="address-line1" maxLength={120} placeholder={t("Улица, номер дома")}/></label>
 {suggestions.length>0&&<div className="rounded-xl border bg-white divide-y" aria-label={t("Подсказки адреса")}>{suggestions.map((s,i)=><button key={i} type="button" className="block w-full p-2 text-left text-sm hover:bg-gray-50" onClick={()=>{setPicked(s.value);onAddress(s.value);setSuggestions([])}}>{s.label}</button>)}<div className="p-2 text-xs text-gray-500">Яндекс Карты</div></div>}
 <label className="block space-y-1"><div className="text-sm text-gray-600">{t("Квартира, офис, подъезд (необязательно)")}</div><input className="w-full border rounded-xl px-3 py-2" value={details} onChange={e=>onDetails(e.target.value)} autoComplete="address-line2" maxLength={80}/></label>
 </div>;
}
