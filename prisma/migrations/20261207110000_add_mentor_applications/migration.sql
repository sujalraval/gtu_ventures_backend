-- Mentor self-onboarding: a mentor applies through the public site, an
-- administrator approves, and approval publishes them into the website
-- directory (WebMentor).
--
-- Purely additive: one enum and one table. Nothing existing is altered, so this
-- cannot affect the startup application flow — which is the point. Mentors are
-- not startup users and their submissions stay out of the ERP's application and
-- review tables entirely.

CREATE TYPE "MentorApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "MentorApplication" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "designation" TEXT,
    "org" TEXT,
    "industry" TEXT,
    "years" TEXT,
    "bio" TEXT,
    "expertise" JSONB,
    "support" JSONB,
    "mtype" JSONB,
    "engagement" TEXT,
    "mode" TEXT,
    "sectors" TEXT,
    "languages" TEXT,
    "linkedin" TEXT,
    "website" TEXT,
    "photo" TEXT,
    "status" "MentorApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" INTEGER,
    "publishedMentorId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MentorApplication_pkey" PRIMARY KEY ("id")
);

-- The review queue reads pending-first, newest-first; this is that query.
CREATE INDEX "MentorApplication_status_createdAt_idx" ON "MentorApplication"("status", "createdAt");
