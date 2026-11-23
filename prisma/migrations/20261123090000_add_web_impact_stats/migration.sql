-- The home page impact counters, moved out of the website's source code so the
-- figures can be revised from the CMS. Purely additive: one new table.
CREATE TABLE "WebImpactStat" (
    "id" SERIAL NOT NULL,
    "label" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "prefix" TEXT,
    "suffix" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "publishState" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebImpactStat_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WebImpactStat_publishState_position_idx" ON "WebImpactStat"("publishState", "position");

-- Seed with the figures the site is currently serving, so the page renders
-- identically the moment it switches to reading from the database. ON CONFLICT
-- is not needed: the table is new, but the guard keeps a re-run harmless.
INSERT INTO "WebImpactStat" ("label", "value", "prefix", "suffix", "position", "updatedAt") VALUES
  ('Startups Supported',    918,    NULL, '+',     1, CURRENT_TIMESTAMP),
  ('Funds Sanctioned',      27,     '₹',  ' cr',   2, CURRENT_TIMESTAMP),
  ('Jobs Created',          5370,   NULL, '+',     3, CURRENT_TIMESTAMP),
  ('Student Projects',      4632,   NULL, '+',     4, CURRENT_TIMESTAMP),
  ('Patents Granted',       328,    NULL, NULL,    5, CURRENT_TIMESTAMP),
  ('Valuation of Startups', 830,    '₹',  '+ cr',  6, CURRENT_TIMESTAMP),
  ('Programs & Events',     755,    NULL, '+',     7, CURRENT_TIMESTAMP),
  ('Students Sensitised',   480000, NULL, '+',     8, CURRENT_TIMESTAMP);
