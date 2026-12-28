// app/api/checkout/route.ts
export const runtime = "nodejs";
export const revalidate = 0;

import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeCheckoutPhone } from "@/lib/checkoutPhone";
import { buildOrderFromCart, makeOrderNumber } from "@/lib/order";
import {
  recordCustomerNotificationResult,
  recordOrderNotificationResult,
} from "@/lib/orderNotifications";
import { sendOrderMessengerNotification } from "@/lib/orderMessengerNotifications";
import { getStorePolicy } from "@/lib/storePolicy";
import { prisma } from "@/lib/prisma";
import { notifyAdminNewOrder, notifyCustomerOrderCreated } from "@/lib/notify";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { createOrderAccessToken, orderAccessUrl } from "@/lib/orderAccess";

const CheckoutSchema = z
  .object({
    customerName: z.string().min(2).max(80),
    phone: z.string().min(6).max(30).refine(v=>normalizeCheckoutPhone(v)!==null),
    city: z.string().trim().min(2).max(100).optional(),
    addressDetails: z.string().trim().max(80).optional(),
    email: z.string().email().optional().or(z.literal("")),
    messenger: z.enum(["WHATSAPP", "TELEGRAM"]).optional(),
    messengerContact: z.string().max(120).optional().or(z.literal("")),
    deliveryType: z.literal("delivery"),
    address: z.string().max(250).optional().or(z.literal("")),
    comment: z.string().max(500).optional().or(z.literal("")),
    paymentMethod: z.enum(["CASH", "KASPI_TRANSFER"]).default("KASPI_TRANSFER"),
    cart: z
      .array(
        z.object({
          id: z.string().min(1),
          qty: z.number().int().positive(),
        }),
      )
      .min(1),
  })
  .superRefine((data, ctx) => {
    const email = String(data.email || "").trim();
    if (email) return;

    if (!data.messenger) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["messenger"],
        message: "Выберите WhatsApp или Telegram для связи по заказу",
      });
    }
  });

function asArrayVariants(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === "object",
      )
    : [];
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (ip) {
    const rateLimit = await checkRateLimit(`checkout:${ip}`, 8, 60_000);
    if (!rateLimit.ok) {
      return NextResponse.json(
        {
          error: "too_many_requests",
          message: "Слишком много запросов. Попробуйте позже.",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSec) },
        },
      );
    }
  }

  try {
    const data = CheckoutSchema.parse(await req.json().catch(() => ({})));
    const email = String(data.email || "").trim();
    const phone = normalizeCheckoutPhone(data.phone)!;
    const notificationChannel = email ? "EMAIL" : data.messenger!;
    const notificationContact = email
      ? email
      : data.messenger === "WHATSAPP"
        ? String(data.messengerContact || "").trim() || phone
        : phone;

    const street = String(data.address || "").trim();
    const address = [data.city,street,data.addressDetails].filter(Boolean).join(", ");

    if (street.length < 5 || address.length > 250) {
      return NextResponse.json(
        { error: "validation_error", message: "Укажите адрес доставки" },
        { status: 400 },
      );
    }

    const built = await buildOrderFromCart(data.cart);
    if (built.error) {
      return NextResponse.json(
        {
          error: built.error,
          message: "Корзина пуста или товары недоступны",
        },
        { status: 400 },
      );
    }

    // Delivery fee is configured by the store on the server, never trusted from the cart.
    const { deliveryPrice } = getStorePolicy();
    const totalAmount = built.total + (deliveryPrice ?? 0);
    const orderNumber = makeOrderNumber();
    const access = createOrderAccessToken(orderNumber);
    const paymentDueAt =
      data.paymentMethod === "KASPI_TRANSFER"
        ? new Date(Date.now() + 24 * 60 * 60 * 1000)
        : null;

    const created = await prisma.$transaction(async (tx) => {
      const productIds = Array.from(
        new Set(built.items.map((item) => item.productId)),
      );

      const products = await tx.product.findMany({
        where: {
          id: { in: productIds },
          isPublished: true,
        },
        select: {
          id: true,
          stock: true,
          variants: true,
        },
      });

      const productMap = new Map(
        products.map((product) => [product.id, product]),
      );

      for (const item of built.items) {
        const product = productMap.get(item.productId);
        if (!product) throw new Error("product_missing");

        if (!item.variantId) {
          if (product.stock < item.qty) throw new Error("out_of_stock");
          continue;
        }

        const variants = asArrayVariants(product.variants);
        const variant = variants.find(
          (row) => String(row.id ?? "") === item.variantId,
        );
        if (!variant) throw new Error("variant_missing");

        const variantStock = Math.trunc(Number(variant.stock) || 0);
        if (variantStock < item.qty) throw new Error("out_of_stock");
      }

      for (const item of built.items) {
        const product = productMap.get(item.productId);
        if (!product) throw new Error("product_missing");

        if (!item.variantId) {
          const reserved = await tx.product.updateMany({
            where: {
              id: item.productId,
              isPublished: true,
              stock: { gte: item.qty },
            },
            data: { stock: { decrement: item.qty } },
          });
          if (reserved.count !== 1) throw new Error("out_of_stock");
          continue;
        }

        const variants = asArrayVariants(product.variants);
        const index = variants.findIndex(
          (row) => String(row.id ?? "") === item.variantId,
        );
        if (index < 0) throw new Error("variant_missing");

        const current = variants[index] || {};
        const nextStock = Math.trunc(Number(current.stock) || 0) - item.qty;
        const nextVariants = [...variants];
        nextVariants[index] = { ...current, stock: nextStock };

        await tx.product.update({
          where: { id: item.productId },
          data: {
            variants: nextVariants as unknown as Prisma.InputJsonValue,
          },
        });

        productMap.set(item.productId, {
          ...product,
          variants: nextVariants as unknown as Prisma.JsonValue,
        });
      }

      return tx.order.create({
        data: {
          orderNumber,
          customerName: data.customerName.trim(),
          phone,
          email: email || null,
          notificationChannel,
          notificationContact,
          deliveryType: "delivery",
          address,
          comment: data.comment ? data.comment.trim() : null,
          currency: "KZT",
          totalAmount,
          shippingPrice: deliveryPrice,
          status: "NEW",
          paymentMethod: data.paymentMethod,
          paymentStatus: data.paymentMethod === "CASH" ? "DUE_ON_DELIVERY" : "UNPAID",
          paymentDueAt,
          customerAccessTokenHash: access.tokenHash,
          customerNotificationStatus: email ? "PENDING" : "SKIPPED",
          messengerNotificationStatus:
            notificationChannel === "EMAIL" ? "SKIPPED" : "PENDING",
          messengerNotificationEvent:
            notificationChannel === "EMAIL" ? null : "ORDER_CREATED",
          items: {
            create: built.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId,
              title: item.title,
              unitPrice: item.unitPrice,
              qty: item.qty,
              lineTotal: item.lineTotal,
              image: item.image ?? null,
              sku: item.sku ?? null,
            })),
          },
        },
        select: {
          id: true,
          orderNumber: true,
          totalAmount: true,
          paymentDueAt: true,
        },
      });
    }, {
      // A second checkout must not overwrite stock read by the first checkout,
      // including the JSON variants stored in the product row.
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });

    const notificationArgs = {
      orderId: created.id,
      orderNumber: created.orderNumber,
      totalAmount: created.totalAmount,
      customerName: data.customerName,
      phone,
      customerEmail: email || null,
      notificationChannel,
      notificationContact,
      orderAccessUrl: orderAccessUrl(access.token),
      deliveryType: "delivery",
      address,
      comment: data.comment ? data.comment.trim() : null,
      paymentMethod: data.paymentMethod,
      paymentDueAt: created.paymentDueAt,
      items: built.items.map((item) => ({
        title: item.title,
        qty: item.qty,
        lineTotal: item.lineTotal,
        sku: item.sku,
      })),
    };

    // The order has already committed. A failed notification must not turn the
    // checkout response into 500 and cause the customer to submit it again.
    try {
      const notification = await notifyAdminNewOrder(notificationArgs);
      await recordOrderNotificationResult(created.id, notification);
    } catch (error) {
      console.error("CHECKOUT ADMIN NOTIFICATION ERROR", error);
    }

    try {
      if (email) {
        const customerNotification = await notifyCustomerOrderCreated(notificationArgs);
        await recordCustomerNotificationResult(created.id, customerNotification);
      } else {
        await sendOrderMessengerNotification(created.id, "ORDER_CREATED");
      }
    } catch (error) {
      console.error("CHECKOUT CUSTOMER NOTIFICATION ERROR", error);
    }

    return NextResponse.json(
      {
        ok: true,
        orderId: created.id,
        orderNumber: created.orderNumber,
        accessToken: access.token,
        accessUrl: orderAccessUrl(access.token),
        notificationChannel,
      },
      { status: 200 },
    );
  } catch (error: any) {
    if (error?.name === "ZodError") {
      return NextResponse.json(
        { error: "validation_error", issues: error.issues },
        { status: 400 },
      );
    }

    const message = String(error?.message || "");
    if (error?.code === "P2034") {
      return NextResponse.json(
        {
          error: "stock_conflict",
          message: "Остатки изменились во время оформления. Повторите заказ.",
        },
        { status: 409 },
      );
    }
    if (message === "out_of_stock") {
      return NextResponse.json(
        {
          error: "out_of_stock",
          message: "Не хватает товара на складе. Обновите корзину.",
        },
        { status: 409 },
      );
    }
    if (message === "variant_missing" || message === "product_missing") {
      return NextResponse.json(
        {
          error: "not_available",
          message: "Часть товаров недоступна. Обновите корзину.",
        },
        { status: 409 },
      );
    }

    console.error("CHECKOUT CREATE ORDER ERROR:", message || error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
