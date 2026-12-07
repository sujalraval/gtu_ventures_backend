-- Post-event reports: a write-up on the event itself, plus a gallery of
-- photographs. Purely additive — two new columns and one new table.
ALTER TABLE "Event" ADD COLUMN "reportSummary" TEXT;
ALTER TABLE "Event" ADD COLUMN "reportPublishedAt" TIMESTAMP(3);

CREATE TABLE "EventPhoto" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "caption" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventPhoto_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EventPhoto_eventId_position_idx" ON "EventPhoto"("eventId", "position");

-- Deleting an event takes its photo rows with it; the files on disk are
-- cleaned up by the delete endpoint, which unlinks before removing the row.
ALTER TABLE "EventPhoto" ADD CONSTRAINT "EventPhoto_eventId_fkey"
    FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
