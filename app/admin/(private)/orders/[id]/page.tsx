// app/admin/(private)/orders/[id]/page.tsx
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import QazPostShippingPanel from "./QazPostShippingPanel";
import { isOrderFulfillmentAllowed } from "@/lib/orderFulfillmentPolicy";

export const runtime = "nodejs";

const statuses = ["NEW", "CONFIRMED", "PACKING", "SHIPPED", "DONE", "CANCELED"] as const;
const paymentStatuses = ["UNPAID", "DUE_ON_DELIVERY", "PENDING", "PAID", "REFUNDED"] as const;

function statusLabel(s: string) {
  const map: Record<string, string> = {
    NEW: "Новый",
    CONFIRMED: "Подтверждён",
    PACKING: "Сборка",
    SHIPPED: "Отправлен",
    DONE: "Завершён",
    CANCELED: "Отменён",
  };
  return map[s] || s;
}

function paymentStatusLabel(s: string) {
  const map: Record<string, string> = {
    UNPAID: "Не оплачен",
    DUE_ON_DELIVERY: "Оплата при получении",
    PENDING: "Ожидает проверки",
    PAID: "Оплачен",
    REFUNDED: "Возврат",
  };
  return map[s] || s;
}

function paymentMethodLabel(s: string) {
  return s === "KASPI_TRANSFER" ? "Перевод на Kaspi" : "Оплата при получении";
}

function notificationChannelLabel(s?: string | null) {
  if (s === "WHATSAPP") return "WhatsApp";
  if (s === "TELEGRAM") return "Telegram";
  if (s === "EMAIL") return "Email";
  return s || "—";
}

function messengerStatusLabel(s?: string | null) {
  if (s === "SENT") return "отправлено";
  if (s === "FAILED") return "ошибка отправки";
  if (s === "PENDING") return "ожидает отправки";
  return "не отправлялось";
}

export default async function AdminOrderDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const order = await prisma.order.findUnique({
    where: { id: params.id },
    include: { items: { orderBy: { createdAt: "asc" } } },
  });

  if (!order) {
    return (
      <div className="space-y-3">
        <div className="text-red-600">Заказ не найден</div>
        <Link className="underline" href="/admin/orders">
          Назад
        </Link>
      </div>
    );
  }

  const ordersHref = order.archivedAt ? "/admin/orders?view=archive" : "/admin/orders";
  const returnTo = `/admin/orders/${order.id}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="text-sm text-gray-500">
            <Link className="hover:underline" href={ordersHref}>
              {order.archivedAt ? "Архив заказов" : "Заказы"}
            </Link>{" "}
            / {order.orderNumber}
          </div>
          <h1 className="text-xl font-bold">{order.orderNumber}</h1>
          <div className="text-sm text-gray-600">
            {new Date(order.createdAt).toLocaleString("ru-RU")} •{" "}
            {order.totalAmount.toLocaleString("ru-RU")} ₸
          </div>
        </div>

        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          {order.archivedAt ? (
            <form action={`/admin/orders/${order.id}/archive`} method="post">
              <input type="hidden" name="action" value="restore" />
              <input type="hidden" name="returnTo" value={returnTo} />
              <button className="px-3 py-2 rounded-xl bg-black text-white text-sm" type="submit">
                Восстановить из архива
              </button>
            </form>
          ) : (
            <>
              <form
                action={`/admin/orders/${order.id}/status`}
                method="post"
                className="flex gap-2 items-center"
              >
                <select
                  name="status"
                  defaultValue={String(order.status)}
                  className="border rounded-xl px-3 py-2 text-sm bg-white"
                  aria-label="Статус заказа"
                >
                  {statuses.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
                <button className="px-3 py-2 rounded-xl bg-black text-white text-sm" type="submit">
                  Сохранить статус
                </button>
              </form>

              <form
                action={`/admin/orders/${order.id}/status`}
                method="post"
                className="flex gap-2 items-center"
              >
                <select
                  name="paymentStatus"
                  defaultValue={String(order.paymentStatus)}
                  className="border rounded-xl px-3 py-2 text-sm bg-white"
                  aria-label="Статус оплаты"
                >
                  {paymentStatuses.map((s) => (
                    <option key={s} value={s}>
                      {paymentStatusLabel(s)}
                    </option>
                  ))}
                </select>
                <button className="px-3 py-2 rounded-xl border bg-white text-sm" type="submit">
                  Сохранить оплату
                </button>
              </form>

              <form action={`/admin/orders/${order.id}/archive`} method="post">
                <input type="hidden" name="action" value="archive" />
                <input type="hidden" name="returnTo" value={returnTo} />
                <button className="px-3 py-2 rounded-xl border bg-white text-sm" type="submit">
                  В архив
                </button>
              </form>
            </>
          )}
        </div>
      </div>

      {order.archivedAt && (
        <div className="rounded-2xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          Заказ находится в архиве с {new Date(order.archivedAt).toLocaleString("ru-RU")}.
          Статус заказа и оплаты заблокированы до восстановления.
        </div>
      )}

      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
        {order.paymentStatus === "REFUNDED"
          ? "Оплата возвращена. Сборка, отправка и завершение заказа заблокированы."
          : order.paymentMethod === "KASPI_TRANSFER"
            ? isOrderFulfillmentAllowed({
                paymentMethod: order.paymentMethod,
                paymentStatus: order.paymentStatus,
                orderStatus: "SHIPPED",
              })
              ? "Предоплата подтверждена: заказ можно отправлять."
              : "Для перевода на Kaspi сначала отметьте оплату как «Оплачен»; до этого отправка заблокирована."
            : order.paymentStatus === "PAID"
              ? "Оплата получена."
              : "Оплата при получении: отправка разрешена, но завершить заказ можно только после получения денег."}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-2xl border p-4 space-y-2">
          <div className="font-bold">Клиент</div>
          <div className="text-sm space-y-1">
            <div>
              <span className="text-gray-600">Имя:</span> {order.customerName}
            </div>
            <div>
              <span className="text-gray-600">Телефон:</span> {order.phone}
            </div>
            {order.email && (
              <div>
                <span className="text-gray-600">Email:</span> {order.email}
              </div>
            )}
            <div>
              <span className="text-gray-600">Канал связи:</span>{" "}
              <span className="font-semibold">{notificationChannelLabel(order.notificationChannel)}</span>
            </div>
            {order.notificationContact && (
              <div>
                <span className="text-gray-600">Контакт для уведомлений:</span>{" "}
                {order.notificationContact}
              </div>
            )}
            {order.notificationChannel === "TELEGRAM" && (
              <div>
                <span className="text-gray-600">Telegram-бот:</span>{" "}
                <span className="font-semibold">
                  {order.telegramChatId ? "подключён" : "ожидает подключения клиентом"}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border p-4 space-y-2">
          <div className="font-bold">Доставка и оплата</div>
          <div className="text-sm space-y-1">
            <div>
              <span className="text-gray-600">Тип:</span> {order.deliveryType === "delivery" ? "Доставка" : "Самовывоз"}
            </div>
            <div>
              <span className="text-gray-600">Адрес:</span> {order.address || "—"}
            </div>
            <div>
              <span className="text-gray-600">Способ оплаты:</span> {paymentMethodLabel(String(order.paymentMethod))}
            </div>
            <div>
              <span className="text-gray-600">Оплата:</span>{" "}
              <span className="font-semibold">{paymentStatusLabel(String(order.paymentStatus))}</span>
            </div>
            {order.paidAt && (
              <div>
                <span className="text-gray-600">Оплачено:</span>{" "}
                {new Date(order.paidAt).toLocaleString("ru-RU")}
              </div>
            )}
            {order.paymentDueAt && order.paymentStatus !== "PAID" && (
              <div>
                <span className="text-gray-600">Оплатить до:</span>{" "}
                {new Date(order.paymentDueAt).toLocaleString("ru-RU")}
              </div>
            )}
            {order.paymentReportedAt && (
              <div>
                <span className="text-gray-600">Клиент сообщил об оплате:</span>{" "}
                {new Date(order.paymentReportedAt).toLocaleString("ru-RU")}
              </div>
            )}
            {order.paymentReportedNote && (
              <div>
                <span className="text-gray-600">Комментарий об оплате:</span>{" "}
                {order.paymentReportedNote}
              </div>
            )}
            <div>
              <span className="text-gray-600">Комментарий:</span> {order.comment || "—"}
            </div>
          </div>
        </div>
      </div>

      <QazPostShippingPanel
        orderId={order.id}
        returnTo={returnTo}
        paymentStatus={String(order.paymentStatus)}
        paymentMethod={String(order.paymentMethod)}
        shippingServiceCode={order.shippingServiceCode}
        shippingStatus={order.shippingStatus}
        trackingNumber={order.trackingNumber}
        shippingPrice={order.shippingPrice}
        shippingWeightGrams={order.shippingWeightGrams}
        shipmentLabelUrl={order.shipmentLabelUrl}
        shippedAt={order.shippedAt}
        deliveredAt={order.deliveredAt}
        shippingUpdatedAt={order.shippingUpdatedAt}
      />

      <div className="rounded-2xl border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600">
            <tr>
              <th className="text-left p-3">Позиция</th>
              <th className="text-right p-3">Цена</th>
              <th className="text-right p-3">Количество</th>
              <th className="text-right p-3">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((it) => (
              <tr key={it.id} className="border-t">
                <td className="p-3">
                  <div className="font-semibold">{it.title}</div>
                  <div className="text-xs text-gray-500">{it.productId}</div>
                </td>
                <td className="p-3 text-right whitespace-nowrap">
                  {it.unitPrice.toLocaleString("ru-RU")} ₸
                </td>
                <td className="p-3 text-right">{it.qty}</td>
                <td className="p-3 text-right whitespace-nowrap">
                  {it.lineTotal.toLocaleString("ru-RU")} ₸
                </td>
              </tr>
            ))}
            <tr className="border-t bg-gray-50">
              <td className="p-3 font-bold" colSpan={3}>
                Итого
              </td>
              <td className="p-3 text-right font-bold whitespace-nowrap">
                {order.totalAmount.toLocaleString("ru-RU")} ₸
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="text-sm text-gray-600 space-y-1">
        <div>
          Статус заказа: <span className="font-semibold">{statusLabel(String(order.status))}</span>
        </div>
        {order.archivedAt && (
          <div>
            Архивирован: <span className="font-semibold">{new Date(order.archivedAt).toLocaleString("ru-RU")}</span>
          </div>
        )}
        {order.email && (
          <div>
            Уведомление клиенту:{" "}
            <span className="font-semibold">
              {order.customerNotificationStatus === "SENT"
                ? "отправлено"
                : order.customerNotificationStatus === "FAILED"
                  ? "ошибка отправки"
                  : "ожидает отправки"}
            </span>
          </div>
        )}
        {!order.email && order.notificationChannel && (
          <div>
            Уведомления через {notificationChannelLabel(order.notificationChannel)}:{" "}
            <span className="font-semibold">
              {messengerStatusLabel(order.messengerNotificationStatus)}
            </span>
            {order.messengerNotificationLastError === "whatsapp_not_configured"
              ? " • WhatsApp не подключён: свяжитесь с покупателем вручную."
              : order.messengerNotificationLastError === "telegram_not_configured" ||
                  order.messengerNotificationLastError === "telegram_not_linked"
                ? " • Telegram недоступен: свяжитесь с покупателем вручную."
                : order.messengerNotificationLastError
                  ? ` • ${order.messengerNotificationLastError}`
                  : ""}
          </div>
        )}
        {order.email && order.paymentMethod === "KASPI_TRANSFER" && order.status === "CONFIRMED" && (
          <div>
            Письмо с реквизитами:{" "}
            <span className="font-semibold">
              {order.paymentNotificationStatus === "SENT"
                ? "отправлено"
                : order.paymentNotificationStatus === "FAILED"
                  ? "ошибка отправки"
                  : "ожидает отправки"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
