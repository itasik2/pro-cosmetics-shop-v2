// app/checkout/page.tsx
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "default-no-store";

import { headers } from "next/headers";
import { getScopedEnv } from "@/lib/siteConfig";
import { getStorePolicy } from "@/lib/storePolicy";
import { getCustomerMessengerAvailability } from "@/lib/messenger";
import CheckoutClient from "./CheckoutClient";
import { requestLocale } from "@/lib/i18nServer";
import { uiText } from "@/lib/i18n";

export default async function Page() {
  const locale = await requestLocale();
  const { deliveryPrice, deliveryTerms } = getStorePolicy();
  const h=await headers();
  let detectedCity="";
  if(h.get("x-vercel-ip-country")==="KZ") { try { detectedCity=decodeURIComponent(h.get("x-vercel-ip-city")||"").slice(0,100); } catch {} }
  return <CheckoutClient detectedCity={detectedCity} suggestEnabled={Boolean(getScopedEnv("ADDRESS_DIRECTORY_ENABLED").trim() === "true")} deliveryPrice={deliveryPrice} deliveryTerms={uiText(locale, deliveryTerms)} messengerAvailability={getCustomerMessengerAvailability()} />;
}
