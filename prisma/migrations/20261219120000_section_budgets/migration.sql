-- Sections get a time budget, key topics and a status; their classes are now written lazily.
ALTER TABLE "CourseSection" ADD COLUMN "topics" JSONB;
ALTER TABLE "CourseSection" ADD COLUMN "minutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CourseSection" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'planned';
-- sections from before this change already have their classes
UPDATE "CourseSection" SET "status" = 'ready';
UPDATE "CourseSection" SET "minutes" = COALESCE((SELECT SUM("minutes") FROM "CourseClass" c WHERE c."courseId" = "CourseSection"."courseId" AND c."sectionId" = "CourseSection"."id" AND c."removed" = 0), 0);
