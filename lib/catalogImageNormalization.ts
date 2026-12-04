import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { normalizeProductImage } from "@/lib/productImageNormalization";
import { prisma } from "@/lib/prisma";
import { paginateImageNormalizationProducts } from "@/lib/imageNormalizationPagination";
import { blobMediaEnabled } from "@/lib/vercelBlobImages";

type Variant = {
  id?: unknown;
  image?: unknown;
  [key: string]: unknown;
};

type AttemptRow = {
  productId: string;
  targetKey: string;
  sourceUrlHash: string;
  attempts: number;
  status: string;
  lastError: string | null;
  lastAttemptAt: Date | null;
};

const MAX_ATTEMPTS = 3;
const RETRY_COOLDOWN_MS = 60 * 60 * 1000;

function isHttpsImage(value: unknown): value is string {
  return typeof value === "string" && /^https:\/\//i.test(value.trim());
}

export function isNormalizedProductImage(value: unknown) {
  return typeof value === "string" && (
    (!blobMediaEnabled() && isCloudinaryPhoto(value) && value.includes("e_background_removal")) ||
    /^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\/pro-cosmetics\/products\/(?:processed|background-removed)\//i.test(value)
  );
}

function isCloudinaryPhoto(url: string) {
  return hostname(url.trim()) === "res.cloudinary.com";
}

const photoSourcesSelect = {
  imageSourceUrl: true,
  images: { select: { url: true, sourceUrl: true } },
} satisfies Prisma.ProductSelect;

export function catalogPhotoSources(
  current: string,
  product: { image: string; imageSourceUrl: string | null; images: { url: string; sourceUrl: string | null }[] },
) {
  if (!blobMediaEnabled() || !isCloudinaryPhoto(current)) return [current];
  const exact = product.images.filter((image) => image.url === current).map((image) => image.sourceUrl);
  return [...new Set([...exact, ...(current === product.image.trim() ? [product.imageSourceUrl] : [])]
    .filter(isHttpsImage).map((url) => url.trim()).filter((url) => !isCloudinaryPhoto(url)))];
}

async function normalizeCatalogPhoto(current: string, product: Parameters<typeof catalogPhotoSources>[1]) {
  const sources = catalogPhotoSources(current, product);
  if (!sources.length) throw new Error("Для этого фото нет сохранённого исходника вне Cloudinary.");
  let lastError: unknown;
  for (const source of sources) {
    try {
      const normalized = await normalizeProductImage(source, {
        folder: "pro-cosmetics/products/catalog-originals",
      });
      return { normalized, source };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function needsNormalization(value: unknown) {
  return isHttpsImage(value) && !isNormalizedProductImage(value);
}

/** Only old, successfully prepared Blob images need an explicit scale upgrade. */
export function needsProductScaleUpgrade(value: unknown): value is string {
  return typeof value === "string" &&
    /^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\/pro-cosmetics\/products\/background-removed\/[^/]+\.webp(?:\?.*)?$/i.test(value);
}

function preservedBlobOriginal(current: string, product: Parameters<typeof catalogPhotoSources>[1]) {
  const saved = product.images.find((item) => item.url === current)?.sourceUrl;
  return typeof saved === "string" &&
    /^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\/pro-cosmetics\/products\/originals\/[^?#]+$/i.test(saved)
    ? saved : null;
}


function isLegacyCloudinaryPhoto(url: string) {
  return blobMediaEnabled() && isCloudinaryPhoto(url);
}

function normalizeVariants(value: unknown): Variant[] {
  return Array.isArray(value)
    ? value.filter((item): item is Variant => Boolean(item && typeof item === "object"))
    : [];
}

function hostname(value: string) {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function sourceUrlHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function variantTargetKey(variant: Variant, index: number) {
  const id = typeof variant.id === "string" ? variant.id.trim() : "";
  return id ? `variant:${id}` : `variant-index:${index}`;
}

function attemptMapKey(productId: string, targetKey: string, sourceUrl: string) {
  return `${productId}|${targetKey}|${sourceUrlHash(sourceUrl)}`;
}

async function loadAttempts(productIds: string[]) {
  if (!productIds.length) return new Map<string, AttemptRow>();

  const rows = await prisma.$queryRaw<AttemptRow[]>(Prisma.sql`
    SELECT
      "productId",
      "targetKey",
      "sourceUrlHash",
      "attempts",
      "status",
      "lastError",
      "lastAttemptAt"
    FROM "ImageNormalizationAttempt"
    WHERE "productId" IN (${Prisma.join(productIds)})
  `);

  const map = new Map<string, AttemptRow>();
  for (const row of rows) {
    map.set(`${row.productId}|${row.targetKey}|${row.sourceUrlHash}`, row);
  }
  return map;
}

function attemptState(attempt: AttemptRow | undefined) {
  if (!attempt) return "ready" as const;
  if (attempt.status === "NEEDS_REVIEW") return "needs_review" as const;

  if (
    attempt.status === "FAILED" &&
    attempt.lastAttemptAt &&
    Date.now() - new Date(attempt.lastAttemptAt).getTime() < RETRY_COOLDOWN_MS
  ) {
    return "cooldown" as const;
  }

  return "ready" as const;
}

async function recordFailure(input: {
  productId: string;
  targetKey: string;
  sourceUrl: string;
  error: string;
}) {
  const hash = sourceUrlHash(input.sourceUrl);
  const rows = await prisma.$queryRaw<Array<{ attempts: number; status: string }>>(Prisma.sql`
    INSERT INTO "ImageNormalizationAttempt" (
      "id",
      "productId",
      "targetKey",
      "sourceUrlHash",
      "sourceUrl",
      "attempts",
      "status",
      "lastError",
      "lastAttemptAt",
      "createdAt",
      "updatedAt"
    ) VALUES (
      ${randomUUID()},
      ${input.productId},
      ${input.targetKey},
      ${hash},
      ${input.sourceUrl},
      1,
      'FAILED',
      ${input.error},
      NOW(),
      NOW(),
      NOW()
    )
    ON CONFLICT ("productId", "targetKey", "sourceUrlHash")
    DO UPDATE SET
      "attempts" = "ImageNormalizationAttempt"."attempts" + 1,
      "status" = CASE
        WHEN "ImageNormalizationAttempt"."attempts" + 1 >= ${MAX_ATTEMPTS}
          THEN 'NEEDS_REVIEW'
        ELSE 'FAILED'
      END,
      "sourceUrl" = EXCLUDED."sourceUrl",
      "lastError" = EXCLUDED."lastError",
      "lastAttemptAt" = NOW(),
      "updatedAt" = NOW()
    RETURNING "attempts", "status"
  `);

  return rows[0] || { attempts: 1, status: "FAILED" };
}

async function clearAttempt(productId: string, targetKey: string, sourceUrl: string) {
  await prisma.$executeRaw(Prisma.sql`
    DELETE FROM "ImageNormalizationAttempt"
    WHERE "productId" = ${productId}
      AND "targetKey" = ${targetKey}
      AND "sourceUrlHash" = ${sourceUrlHash(sourceUrl)}
  `);
}

export async function resetNeedsReviewAttempts() {
  const reset = await prisma.$executeRaw(Prisma.sql`
    UPDATE "ImageNormalizationAttempt"
    SET
      "attempts" = 0,
      "status" = 'PENDING',
      "lastError" = NULL,
      "lastAttemptAt" = NULL,
      "updatedAt" = NOW()
    WHERE "status" = 'NEEDS_REVIEW'
  `);

  return Number(reset) || 0;
}

export async function getCatalogImageNormalizationCounts() {
  const products = await prisma.product.findMany({
    where: { enrichmentStatus: { not: "MERGED" } },
    select: { id: true, image: true, variants: true, isPublished: true },
  });
  const attempts = await loadAttempts(products.map((product) => product.id));

  let normalized = 0;
  let scalePending = 0;
  let remaining = 0;
  let retryPending = 0;
  let needsReview = 0;
  let legacyCloudinary = 0;
  let missing = 0;

  function countTarget(productId: string, targetKey: string, image: unknown, published: boolean) {
    if (targetKey === "primary" && !isHttpsImage(image)) missing += 1;
    if (isHttpsImage(image) && isLegacyCloudinaryPhoto(image)) legacyCloudinary += 1;
    if (published && needsProductScaleUpgrade(image)) scalePending += 1;
    if (isNormalizedProductImage(image)) {
      normalized += 1;
      return;
    }
    if (!needsNormalization(image)) return;

    const sourceUrl = String(image).trim();
    const state = attemptState(attempts.get(attemptMapKey(productId, targetKey, sourceUrl)));
    if (state === "needs_review") needsReview += 1;
    else if (state === "cooldown") retryPending += 1;
    else remaining += 1;
  }

  for (const product of products) {
    countTarget(product.id, "primary", product.image, product.isPublished);

    const variants = normalizeVariants(product.variants);
    for (let index = 0; index < variants.length; index += 1) {
      countTarget(
        product.id,
        variantTargetKey(variants[index], index),
        variants[index].image, product.isPublished,
      );
    }
  }

  return { normalized, scalePending, remaining, retryPending, needsReview, legacyCloudinary, missing };
}

export async function normalizeCatalogImageBatch(maxImages = 3, recoverCloudinary = false) {
  const limit = Math.max(1, Math.min(5, Math.trunc(maxImages) || 3));
  const results: Array<{
    productId: string;
    productName: string;
    target: "primary" | "variant";
    variantId?: string;
    status: "processed" | "failed" | "needs_review";
    attempts?: number;
    error?: string;
  }> = [];
  let handled = 0;

  async function failTarget(input: {
    productId: string;
    productName: string;
    target: "primary" | "variant";
    targetKey: string;
    sourceUrl: string;
    variantId?: string;
    error: unknown;
  }) {
    const message =
      input.error instanceof Error
        ? input.error.message.slice(0, 300)
        : String(input.error || "normalization_failed").slice(0, 300);
    const attempt = await recordFailure({
      productId: input.productId,
      targetKey: input.targetKey,
      sourceUrl: input.sourceUrl,
      error: message,
    });
    results.push({
      productId: input.productId,
      productName: input.productName,
      target: input.target,
      variantId: input.variantId,
      status: attempt.status === "NEEDS_REVIEW" ? "needs_review" : "failed",
      attempts: attempt.attempts,
      error: message,
    });
  }

  // Scan every page, not only the oldest 200 records. An immutable id
  // cursor keeps pagination stable when image updates change updatedAt.
  const pageSize = 200;
  for await (const products of paginateImageNormalizationProducts(
    (cursor) =>
      prisma.product.findMany({
        where: { enrichmentStatus: { not: "MERGED" } },
        orderBy: { id: "asc" },
        take: pageSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, name: true, image: true, variants: true, ...photoSourcesSelect },
      }),
    pageSize,
  )) {
    const attempts = await loadAttempts(products.map((product) => product.id));
    for (const product of products) {
      if (handled >= limit) break;

      if (needsNormalization(product.image) && (recoverCloudinary || !isLegacyCloudinaryPhoto(product.image))) {
        const sourceUrl = product.image.trim();
        const targetKey = "primary";
        const state = attemptState(attempts.get(attemptMapKey(product.id, targetKey, sourceUrl)));

        if (state === "ready") {
          handled += 1;
          try {
            const { normalized, source } = await normalizeCatalogPhoto(sourceUrl, product);

            if (!normalized.processedUrl) {
              await failTarget({
                productId: product.id,
                productName: product.name,
                target: "primary",
                targetKey,
                sourceUrl,
                error: normalized.error || "normalization_failed",
              });
            } else {
              await prisma.$transaction(async (tx) => {
                const changed = await tx.product.updateMany({
                  where: { id: product.id, image: product.image },
                  data: { image: normalized.url },
                });
                if (!changed.count) throw new Error("Фото карточки уже изменилось. Повторите проверку каталога.");
                await tx.productImage.updateMany({
                  where: { productId: product.id },
                  data: { isPrimary: false },
                });
                const existing = await tx.productImage.findFirst({
                  where: { productId: product.id, url: normalized.url },
                  select: { id: true },
                });
                if (existing) {
                  await tx.productImage.update({
                    where: { id: existing.id },
                    data: { isPrimary: true },
                  });
                } else {
                  await tx.productImage.create({
                    data: {
                      productId: product.id,
                      url: normalized.url,
                      sourceUrl: normalized.originalUrl,
                      sourceDomain: hostname(source),
                      width: normalized.width,
                      height: normalized.height,
                      isPrimary: true,
                    },
                  });
                }
              });
              await clearAttempt(product.id, targetKey, sourceUrl);
              results.push({
                productId: product.id,
                productName: product.name,
                target: "primary",
                status: "processed",
              });
            }
          } catch (error) {
            await failTarget({
              productId: product.id,
              productName: product.name,
              target: "primary",
              targetKey,
              sourceUrl,
              error,
            });
          }
        }
      }

      const variants = normalizeVariants(product.variants);
      for (let index = 0; index < variants.length && handled < limit; index += 1) {
        const variant = variants[index];
        if (!needsNormalization(variant.image)) continue;

        const sourceUrl = String(variant.image).trim();
        if (!recoverCloudinary && isLegacyCloudinaryPhoto(sourceUrl)) continue;
        const targetKey = variantTargetKey(variant, index);
        const state = attemptState(attempts.get(attemptMapKey(product.id, targetKey, sourceUrl)));
        if (state !== "ready") continue;

        handled += 1;
        const variantId = typeof variant.id === "string" ? variant.id : undefined;
        try {
          const { normalized, source } = await normalizeCatalogPhoto(sourceUrl, product);
          if (!normalized.processedUrl) {
            await failTarget({
              productId: product.id,
              productName: product.name,
              target: "variant",
              targetKey,
              sourceUrl,
              variantId,
              error: normalized.error || "normalization_failed",
            });
            continue;
          }

          await prisma.$transaction(async (tx) => {
            const latest = await tx.product.findUniqueOrThrow({
              where: { id: product.id }, select: { variants: true, updatedAt: true },
            });
            const current = normalizeVariants(latest.variants);
            const match = current.findIndex((item, i) => variantTargetKey(item, i) === targetKey && item.image === variant.image);
            if (match < 0) throw new Error("Фото варианта уже изменилось. Повторите проверку каталога.");
            current[match] = { ...current[match], image: normalized.url };
            const changed = await tx.product.updateMany({
              where: { id: product.id, updatedAt: latest.updatedAt },
              data: { variants: current as Prisma.InputJsonValue },
            });
            if (!changed.count) throw new Error("Вариант уже изменился. Повторите проверку каталога.");
            await tx.productImage.upsert({
              where: { productId_url: { productId: product.id, url: normalized.url } },
              update: {},
              create: {
                productId: product.id, url: normalized.url, sourceUrl: normalized.originalUrl,
                sourceDomain: hostname(source), width: normalized.width, height: normalized.height,
              },
            });
          });
          variants[index] = { ...variant, image: normalized.url };
          await clearAttempt(product.id, targetKey, sourceUrl);
          results.push({
            productId: product.id,
            productName: product.name,
            target: "variant",
            variantId,
            status: "processed",
          });
        } catch (error) {
          await failTarget({
            productId: product.id,
            productName: product.name,
            target: "variant",
            targetKey,
            sourceUrl,
            variantId,
            error,
          });
        }
      }
    }
    if (handled >= limit) break;
  }

  const counts = await getCatalogImageNormalizationCounts();
  return {
    processed: results.filter((item) => item.status === "processed").length,
    failed: results.filter((item) => item.status === "failed").length,
    movedToReview: results.filter((item) => item.status === "needs_review").length,
    remaining: counts.remaining,
    retryPending: counts.retryPending,
    needsReview: counts.needsReview,
    normalized: counts.normalized,
    legacyCloudinary: counts.legacyCloudinary,
    missing: counts.missing,
    results,
  };
}

/** Explicit admin-only upgrade of legacy prepared photos.
 * Skips already upgraded photos and preserves every existing URL until a
 * new derivative has been stored and the corresponding DB row is updated.
 * Never called from cron; retries use the established attempt budget.
 */
export async function rescaleCatalogImageBatch(maxImages = 5) {
  const limit = Math.max(1, Math.min(5, Math.trunc(maxImages) || 5));
  const results: Array<{
    productId: string; productName: string; target: "primary" | "variant";
    variantId?: string; status: "processed" | "failed" | "needs_review";
    attempts?: number; error?: string;
  }> = [];
  let handled = 0;
  const pageSize = 200;
  for await (const products of paginateImageNormalizationProducts(
    (cursor) => prisma.product.findMany({
      where: { isPublished: true, enrichmentStatus: { not: "MERGED" } },
      orderBy: { id: "asc" },
      take: pageSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, name: true, image: true, variants: true, ...photoSourcesSelect },
    }),
    pageSize,
  )) {
    const attempts = await loadAttempts(products.map((item) => item.id));
    for (const product of products) {
      const variants = normalizeVariants(product.variants);
      const targets = [
        { target: "primary" as const, targetKey: "rescale:primary", image: product.image, variantIndex: -1 },
        ...variants.map((variant, index) => ({
          target: "variant" as const,
          targetKey: "rescale:" + variantTargetKey(variant, index),
          image: variant.image,
          variantIndex: index,
        })),
      ];
      for (const target of targets) {
        if (handled >= limit) break;
        if (!needsProductScaleUpgrade(target.image)) continue;
        const oldUrl = target.image;
        const state = attemptState(attempts.get(attemptMapKey(product.id, target.targetKey, oldUrl)));
        if (state !== "ready") continue;
        handled += 1;
        const variantId = target.variantIndex >= 0 && typeof variants[target.variantIndex]?.id === "string"
          ? variants[target.variantIndex].id as string : undefined;
        try {
          const original = preservedBlobOriginal(oldUrl, product);
          if (!original) throw new Error("Нет сохранённого оригинала для изменения масштаба");
          const normalized = await normalizeProductImage(original, { reuseOriginalUrl: true });
          if (!normalized.processedUrl || !normalized.url.includes("/background-removed/scale-v2/")) {
            throw new Error(normalized.error || "image_scale_normalization_failed");
          }
          await prisma.$transaction(async (tx) => {
            if (target.target === "primary") {
              const updated = await tx.product.updateMany({
                where: { id: product.id, image: oldUrl },
                data: { image: normalized.url },
              });
              if (!updated.count) throw new Error("Основное фото было изменено другим запросом");
              await tx.productImage.updateMany({
                where: { productId: product.id }, data: { isPrimary: false },
              });
              await tx.productImage.create({
                data: {
                  productId: product.id, url: normalized.url,
                  sourceUrl: original, sourceDomain: hostname(original),
                  width: normalized.width, height: normalized.height, isPrimary: true,
                },
              });
            } else {
              const latest = await tx.product.findUniqueOrThrow({
                where: { id: product.id }, select: { variants: true, updatedAt: true },
              });
              const current = normalizeVariants(latest.variants);
              const match = current.findIndex((variant, index) =>
                "rescale:" + variantTargetKey(variant, index) === target.targetKey &&
                variant.image === oldUrl);
              if (match < 0) throw new Error("Фото варианта было изменено другим запросом");
              current[match] = { ...current[match], image: normalized.url };
              const updated = await tx.product.updateMany({
                where: { id: product.id, updatedAt: latest.updatedAt },
                data: { variants: current as Prisma.InputJsonValue },
              });
              if (!updated.count) throw new Error("Варианты уже обновлены другим запросом");
              await tx.productImage.upsert({
                where: { productId_url: { productId: product.id, url: normalized.url } },
                update: {},
                create: {
                  productId: product.id, url: normalized.url, sourceUrl: original,
                  sourceDomain: hostname(original), width: normalized.width,
                  height: normalized.height,
                },
              });
            }
          });
          await clearAttempt(product.id, target.targetKey, oldUrl);
          results.push({
            productId: product.id, productName: product.name,
            target: target.target, variantId, status: "processed",
          });
        } catch (error) {
          const message = error instanceof Error ? error.message.slice(0, 300) : "rescale_failed";
          const attempt = await recordFailure({
            productId: product.id, targetKey: target.targetKey,
            sourceUrl: oldUrl, error: message,
          });
          results.push({
            productId: product.id, productName: product.name,
            target: target.target, variantId,
            status: attempt.status === "NEEDS_REVIEW" ? "needs_review" : "failed",
            attempts: attempt.attempts, error: message,
          });
        }
      }
      if (handled >= limit) break;
    }
    if (handled >= limit) break;
  }
  const counts = await getCatalogImageNormalizationCounts();
  return {
    processed: results.filter((item) => item.status === "processed").length,
    failed: results.filter((item) => item.status === "failed").length,
    movedToReview: results.filter((item) => item.status === "needs_review").length,
    scalePending: counts.scalePending,
    results,
  };
}
