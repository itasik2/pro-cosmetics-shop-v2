export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { archiveOldOrders } from "@/lib/orderArchive";
import { retryPendingOrderNotifications } from "@/lib/orderNotifications";
import { retryPendingMessengerNotifications } from "@/lib/orderMessengerNotifications";
import { cancelExpiredPrepaymentOrders } from "@/lib/orderPayments";
import { runSiteMonitor } from "@/lib/siteMonitor";
import { processPendingStockAlerts } from "@/lib/stockAlerts";

function authorize(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: "cron_secret_not_configured" },
      { status: 503 },
    );
  }

  if ((req.headers.get("authorization") || "") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  return null;
}

async function run(req: Request) {
  const forbidden = authorize(req);
  if (forbidden) return forbidden;

  // A failed monitoring or notification task must not prevent order maintenance.
  // Keep the jobs sequential to avoid concurrent writes to the same orders.
  const failedTasks: string[] = [];
  async function task<T>(name: string, execute: () => Promise<T>): Promise<T | null> {
    try {
      return await execute();
    } catch {
      failedTasks.push(name);
      console.error("SITE MONITOR TASK FAILED", name);
      return null;
    }
  }

  const archivedOrders = await task("archiveOldOrders", archiveOldOrders);
  const monitor = await task("runSiteMonitor", runSiteMonitor);
  const orderNotifications = await task("retryPendingOrderNotifications", retryPendingOrderNotifications);
  const messengerNotifications = await task("retryPendingMessengerNotifications", retryPendingMessengerNotifications);
  const stockAlerts = await task("processPendingStockAlerts", processPendingStockAlerts);
  const expiredOrders = await task("cancelExpiredPrepaymentOrders", cancelExpiredPrepaymentOrders);

  return NextResponse.json({
    ok: failedTasks.length === 0,
    healthy: monitor?.result.isHealthy ?? null,
    responseTimeMs: monitor?.result.responseTimeMs ?? null,
    checks: monitor?.result.checks ?? [],
    notification: monitor?.notification?.status || null,
    orderNotifications,
    messengerNotifications,
    stockAlerts,
    expiredOrders,
    archivedOrders,
    failedTasks,
  }, { status: failedTasks.length ? 500 : 200 });
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
