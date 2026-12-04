"use client";

import { useEffect, useRef, useState } from "react";

type Status = {
  normalized: number;
  remaining: number;
  scalePending: number;
  retryPending: number;
  needsReview: number;
};

type BatchItem = {
  productName: string;
  target: "primary" | "variant";
  status: "processed" | "failed" | "needs_review";
  error?: string;
};

type BatchResult = Status & {
  processed: number;
  failed: number;
  movedToReview: number;
  results?: BatchItem[];
  error?: string;
};

const MAX_BATCHES = 500;
const BATCH_SIZE = 5;

function statusFrom(value: Partial<Status>): Status {
  return {
    normalized: Math.max(0, Number(value.normalized) || 0),
    remaining: Math.max(0, Number(value.remaining) || 0),
    scalePending: Math.max(0, Number(value.scalePending) || 0),
    retryPending: Math.max(0, Number(value.retryPending) || 0),
    needsReview: Math.max(0, Number(value.needsReview) || 0),
  };
}

function pendingCount(status: Status) {
  return status.scalePending + status.remaining;
}

async function jsonResponse(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `Ошибка сервера (HTTP ${response.status})`);
  }
  return data;
}

export default function ImageNormalizationClient() {
  const [status, setStatus] = useState<Status | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [processed, setProcessed] = useState(0);
  const [failed, setFailed] = useState(0);
  const [startCount, setStartCount] = useState(0);
  const [errors, setErrors] = useState<BatchItem[]>([]);
  const stopRequested = useRef(false);
  const running = useRef(false);

  async function refresh() {
    const response = await fetch("/api/admin/products/normalize-images", { cache: "no-store" });
    const current = statusFrom((await jsonResponse(response)) as Status);
    setStatus(current);
    return current;
  }

  useEffect(() => {
    void refresh().catch((error) =>
      setMessage(error instanceof Error ? error.message : "Не удалось получить состояние фотографий."),
    );
  }, []);

  async function processBatch(rescaleProcessed: boolean): Promise<BatchResult> {
    const response = await fetch("/api/admin/products/normalize-images", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit: BATCH_SIZE, rescaleProcessed }),
    });
    return (await jsonResponse(response)) as BatchResult;
  }

  async function normalizeAutomatically() {
    if (running.current) return;
    running.current = true;
    stopRequested.current = false;
    setWorking(true);
    setMessage("");
    setProcessed(0);
    setFailed(0);
    setErrors([]);

    let completed = 0;
    let errorCount = 0;
    let current = status;
    let blocked = false;
    let batches = 0;

    try {
      current = await refresh();
      setStartCount(pendingCount(current));
      // Recreate older prepared photos first, then normalize any unprepared images.
      // Both paths remove the background and save a centered 1200px WebP on white.
      let phase: "rescale" | "new" = current.scalePending ? "rescale" : "new";
      while (!stopRequested.current && batches < MAX_BATCHES) {
        if (phase === "new" && current.remaining === 0) break;
        if (phase === "rescale" && current.scalePending === 0) {
          phase = "new";
          continue;
        }

        batches += 1;
        const batch = await processBatch(phase === "rescale");
        current = statusFrom(batch);
        setStatus(current);
        completed += batch.processed;
        errorCount += batch.failed + batch.movedToReview;
        setProcessed(completed);
        setFailed(errorCount);
        setErrors((previous) => [
          ...previous,
          ...(batch.results || []).filter((item) => item.status !== "processed"),
        ].slice(-8));

        // Exhausted available work (e.g. missing originals or cooldown):
        // do not keep submitting requests for the same images.
        if (batch.processed === 0 && batch.failed === 0 && batch.movedToReview === 0) {
          if (phase === "rescale") {
            phase = "new";
            continue;
          }
          blocked = true;
          break;
        }
      }

      if (stopRequested.current) {
        setMessage(`Остановлено. Готово: ${completed}. Сохранённые результаты не потеряны.`);
      } else if (current && pendingCount(current) === 0) {
        setMessage(`Все доступные фотографии нормализованы. Обработано за запуск: ${completed}.`);
      } else if (blocked || (current && batches < MAX_BATCHES)) {
        setMessage(`Обработано: ${completed}. Остальные изображения ожидают повторной попытки или проверки оригиналов.`);
      } else {
        setMessage(`Обработано: ${completed}. Часть фотографий осталась в очереди; повторный запуск продолжит с них.`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Обработка прервана из-за ошибки.");
    } finally {
      await refresh().catch(() => {});
      running.current = false;
      setWorking(false);
    }
  }

  const pending = status ? pendingCount(status) : 0;
  const ready = status ? Math.max(0, status.normalized - status.scalePending) : 0;
  const percent = startCount > 0
    ? Math.round(Math.min(100, Math.max(0, (startCount - pending) / startCount) * 100))
    : 0;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Фотографии товаров</h1>
        <p className="mt-2 text-sm leading-6 text-gray-600">
          Автоматическая подготовка всех фото: удаление фона, обрезка пустых краёв,
          единый масштаб, центрирование, белый фон и сохранение в WebP (1200 × 1200).
          Исходники и прежние версии остаются в хранилище.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border bg-white p-4">
          <div className="text-sm text-gray-500">Готово</div>
          <div className="mt-1 text-3xl font-semibold tabular-nums">{status ? ready : "…"}</div>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <div className="text-sm text-gray-500">Нужно обработать</div>
          <div className="mt-1 text-3xl font-semibold tabular-nums">{status ? pending : "…"}</div>
        </div>
      </div>

      <div className="rounded-xl border bg-white p-4">
        {working ? (
          <>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>Обработано за запуск: {processed}</span>
              <span className="tabular-nums">{percent}%</span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100" role="progressbar"
              aria-label="Нормализация фотографий" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-gray-800 transition-all" style={{ width: `${percent}%` }} />
            </div>
            <p className="mt-3 text-xs text-gray-500">Ошибок: {failed}. Обработка идёт партиями по 5 фотографий.</p>
            <button
              type="button"
              onClick={() => { stopRequested.current = true; setMessage("Останавливаем после текущей партии…"); }}
              disabled={stopRequested.current}
              className="mt-4 w-full rounded-lg border px-4 py-3 text-sm font-semibold hover:bg-gray-50 disabled:opacity-60"
            >
              Остановить обработку
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!status || pending === 0}
            onClick={() => void normalizeAutomatically()}
            className="w-full rounded-lg bg-gray-900 px-4 py-3 text-sm font-semibold text-white hover:bg-gray-700 disabled:bg-gray-300"
          >
            {pending === 0 && status ? "Все фотографии обработаны" : "Автоматически обработать все фото"}
          </button>
        )}
        <p className="mt-3 text-xs text-gray-500">
          Процесс можно прервать и запустить снова. Для непрерывной обработки держите эту вкладку открытой.
        </p>
      </div>

      {message && (
        <p role="status" className="rounded-xl border bg-gray-50 px-4 py-3 text-sm">{message}</p>
      )}

      {errors.length > 0 && (
        <div className="rounded-xl border p-4">
          <h2 className="font-semibold">Фотографии, требующие внимания</h2>
          <div className="mt-3 space-y-2 text-sm">
            {errors.map((item, index) => (
              <div className="border-b pb-2 last:border-0" key={`${item.productName}-${item.target}-${index}`}>
                <div>{item.productName}{item.target === "variant" ? " · вариант" : ""}</div>
                <div className="text-xs text-gray-500">{item.error || "Требуется проверка исходника"}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!working && status && (status.retryPending > 0 || status.needsReview > 0) && (
        <p className="text-xs text-gray-500">
          Отложено: {status.retryPending}. Требует проверки: {status.needsReview}.
          Неудачные фотографии не блокируют обработку остальных.
        </p>
      )}
    </div>
  );
}
