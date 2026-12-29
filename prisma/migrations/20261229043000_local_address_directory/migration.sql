CREATE TABLE "AddressDirectoryEntry" (
  "cityKey" TEXT NOT NULL,
  "addressKey" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  CONSTRAINT "AddressDirectoryEntry_pkey" PRIMARY KEY ("cityKey", "addressKey")
);
CREATE INDEX "AddressDirectoryEntry_prefix_idx" ON "AddressDirectoryEntry" ("cityKey", "addressKey" text_pattern_ops);
