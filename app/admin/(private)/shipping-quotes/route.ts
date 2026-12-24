import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminGuard";
import { compareShipping, quoteInput } from "@/lib/shipping/quotes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const forbidden = await requireAdmin();
  if (forbidden) return forbidden;
  // Same-origin JSON only; no calls to providers on malformed requests.
  const origin = req.headers.get("origin");
  if (origin !== new URL(req.url).origin || !req.headers.get("content-type")?.startsWith("application/json")) {
    return NextResponse.json({error:"invalid_request"}, {status:403});
  }
  const length=Number(req.headers.get("content-length"));
  if(length>4096) return NextResponse.json({error:"invalid_request"},{status:413});
  const text=await req.text();
  if(text.length>4096) return NextResponse.json({error:"invalid_request"},{status:413});
  let body: unknown;
  try { body=JSON.parse(text); } catch { return NextResponse.json({error:"invalid_request"},{status:400}); }
  const input=quoteInput.safeParse(body);
  if(!input.success) return NextResponse.json({error:"invalid_request"},{status:400});
  return NextResponse.json({carriers:await compareShipping(input.data)}, {headers:{"Cache-Control":"no-store"}});
}
