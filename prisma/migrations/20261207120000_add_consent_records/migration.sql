-- Consent records, for the public application form.
--
-- An applicant submitting through the public site has no account and has had
-- no other opportunity to be told what their information is used for, so the
-- notice is shown on the form and what they agreed to is recorded here.
--
-- The wording shown is stored alongside the version, because consent is to
-- what was said and the notice will be revised. A declined optional purpose is
-- recorded as granted = false rather than omitted.
--
-- Purely additive: one table.

CREATE TABLE "ConsentRecord" (
    "id" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "noticeText" TEXT,
    "noticeVersion" TEXT,
    "granted" BOOLEAN NOT NULL DEFAULT true,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),
    "channel" TEXT,
    "ip" TEXT,

    CONSTRAINT "ConsentRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ConsentRecord_subjectType_subjectId_idx" ON "ConsentRecord"("subjectType", "subjectId");
CREATE INDEX "ConsentRecord_purpose_idx" ON "ConsentRecord"("purpose");
