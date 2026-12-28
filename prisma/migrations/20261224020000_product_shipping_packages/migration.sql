CREATE TABLE "ProductShippingPackage" (
    "productId" TEXT NOT NULL,
    "variantKey" TEXT NOT NULL DEFAULT '',
    "weightGrams" INTEGER NOT NULL CHECK ("weightGrams" BETWEEN 1 AND 30000),
    "lengthMm" INTEGER NOT NULL CHECK ("lengthMm" BETWEEN 10 AND 1200),
    "widthMm" INTEGER NOT NULL CHECK ("widthMm" BETWEEN 10 AND 1200),
    "heightMm" INTEGER NOT NULL CHECK ("heightMm" BETWEEN 10 AND 1200),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductShippingPackage_pkey" PRIMARY KEY ("productId", "variantKey"),
    CONSTRAINT "ProductShippingPackage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
