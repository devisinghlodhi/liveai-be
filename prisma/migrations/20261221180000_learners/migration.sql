-- Whose it is, and what it answers. Existing rows get no owner here: see ReuseService.
ALTER TABLE "Lesson" ADD COLUMN "ownerId" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "matchKey" TEXT;
ALTER TABLE "UsageLog" ADD COLUMN "ownerId" TEXT;
ALTER TABLE "Course" ADD COLUMN "ownerId" TEXT;
ALTER TABLE "Course" ADD COLUMN "matchKey" TEXT;
ALTER TABLE "Course" ADD COLUMN "originId" TEXT;
ALTER TABLE "CourseClass" ADD COLUMN "rewrite" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Course" SET "originId" = "id";
CREATE INDEX "Lesson_ownerId_idx" ON "Lesson"("ownerId");
CREATE INDEX "Lesson_matchKey_idx" ON "Lesson"("matchKey");
CREATE INDEX "Course_ownerId_idx" ON "Course"("ownerId");
CREATE INDEX "Course_matchKey_idx" ON "Course"("matchKey");
CREATE INDEX "Course_originId_idx" ON "Course"("originId");
