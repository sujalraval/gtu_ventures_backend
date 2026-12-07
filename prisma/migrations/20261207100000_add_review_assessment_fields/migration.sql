-- Staff review assessment outcome, ported from GUSEC. The AssessmentResult and
-- AssessmentResultSource types already exist (created by the PCE migration),
-- so only the columns are added here. Purely additive and all nullable, which
-- leaves every review recorded before now honestly unassessed rather than
-- silently counted as an outcome.
ALTER TABLE "ApplicationReview" ADD COLUMN "criteriaComments" JSONB;
ALTER TABLE "ApplicationReview" ADD COLUMN "assessmentResult" "AssessmentResult";
ALTER TABLE "ApplicationReview" ADD COLUMN "resultSource" "AssessmentResultSource";
ALTER TABLE "ApplicationReview" ADD COLUMN "overrideReason" TEXT;
ALTER TABLE "ApplicationReview" ADD COLUMN "ruleSuggestedResult" "AssessmentResult";
ALTER TABLE "ApplicationReview" ADD COLUMN "missingCriteria" TEXT[] DEFAULT ARRAY[]::TEXT[];
