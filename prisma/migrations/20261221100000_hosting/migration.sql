-- CreateTable
CREATE TABLE "Generation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "heartbeatAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancel" TEXT
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "bytes" BLOB NOT NULL,
    "usedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "Generation_sessionId_idx" ON "Generation"("sessionId");

-- CreateIndex
CREATE INDEX "Generation_lessonId_idx" ON "Generation"("lessonId");

-- CreateIndex
CREATE INDEX "StoredFile_usedAt_idx" ON "StoredFile"("usedAt");
