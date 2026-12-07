/**
 * The assessment criteria a staff reviewer scores, server side.
 *
 * Why this exists: the criteria lived only in the frontend
 * (`gusec1/src/lib/assessmentCriteria.ts`), so the server had no idea what a
 * review was made of. It took `totalScore` from the request body and stored it
 * unexamined — meaning the number every dashboard, report and decision rests on
 * was whatever the client said it was, and nothing could tell a miscalculation
 * from a tampered payload. The total is now computed here from the individual
 * criterion scores and any client-supplied total is ignored.
 *
 * The list must stay in step with the frontend's. It is also served over the API
 * (`GET /api/applications/review/criteria`) so the form can read it from here
 * rather than holding a second copy that silently drifts.
 */

export interface AssessmentCriterion {
  /** Matches the form field; the stored column is `${key}Score`. */
  key: string;
  label: string;
  /** Percentage contribution to the total. The set sums to 100. */
  weight: number;
  /** Highest score a reviewer can give for this criterion. */
  max: number;
  /**
   * Whether a review may be submitted without it.
   *
   * All five are mandatory today. Kept as a flag rather than assumed, because
   * the requirement is that mandatory criteria are validated — which needs the
   * concept to exist even while every member of the list carries it.
   */
  isMandatory: boolean;
}

export const ASSESSMENT_CRITERIA: AssessmentCriterion[] = [
  { key: 'screening', label: 'Initial Screening', weight: 15, max: 100, isMandatory: true },
  { key: 'business', label: 'Business Idea & Model', weight: 25, max: 100, isMandatory: true },
  { key: 'market', label: 'Market Potential', weight: 20, max: 100, isMandatory: true },
  { key: 'innovation', label: 'Innovation Level', weight: 25, max: 100, isMandatory: true },
  { key: 'feasibility', label: 'Technology Feasibility', weight: 15, max: 100, isMandatory: true },
];

export const CRITERION_KEYS = ASSESSMENT_CRITERIA.map((c) => c.key);

/** The stored column on ApplicationReview for a given criterion. */
export const scoreFieldFor = (key: string) => `${key}Score`;

/** The highest total the weighting can produce, which is what a percentage is of. */
export const MAX_TOTAL = ASSESSMENT_CRITERIA.reduce(
  (n, c) => n + (c.max * c.weight) / 100,
  0,
);

export interface ScoredReview {
  /** Clamped criterion scores, keyed by `${key}Score`. */
  scores: Record<string, number>;
  /** Weighted total, to one decimal. */
  totalScore: number;
  /** Total as a percentage of the maximum achievable. */
  percent: number;
  /** Mandatory criteria the caller left out entirely. */
  missing: string[];
}

/**
 * Score a submitted review from its criterion values.
 *
 * "Missing" means the criterion was not supplied at all, not that it scored
 * zero — a reviewer may legitimately give nothing for a criterion, and treating
 * that as an omission would make a deliberate zero impossible to record.
 */
export function scoreReview(input: Record<string, any>): ScoredReview {
  const scores: Record<string, number> = {};
  const missing: string[] = [];
  let total = 0;

  for (const c of ASSESSMENT_CRITERIA) {
    const field = scoreFieldFor(c.key);
    // Accepted either as `screeningScore` or as `screening`, because both
    // spellings are in use across the existing callers.
    const raw = input[field] ?? input[c.key];
    const supplied = raw !== undefined && raw !== null && raw !== '';

    if (!supplied) {
      if (c.isMandatory) missing.push(c.key);
      scores[field] = 0;
      continue;
    }

    const n = Number(raw);
    const safe = Number.isFinite(n) ? Math.max(0, Math.min(n, c.max)) : 0;
    scores[field] = safe;
    total += (safe * c.weight) / 100;
  }

  const totalScore = Math.round(total * 10) / 10;
  return {
    scores,
    totalScore,
    percent: MAX_TOTAL > 0 ? Math.round((totalScore / MAX_TOTAL) * 1000) / 10 : 0,
    missing,
  };
}

/**
 * The criteria, with any wording an administrator configured in the
 * Evaluation Criteria master applied over the top.
 *
 * Only the label and the description are overlaid. The weight, the maximum and
 * the mandatory flag stay exactly as they are compiled, because `scoreReview`
 * computes `totalScore` from them and `ApplicationReview` stores that total -
 * so a form showing one weight while the scoring used another would be worse
 * than no configurability at all. The Admin Masters screen marks those three
 * read-only for the same reason.
 *
 * If the master has not been seeded, or the request fails, this returns the
 * compiled list unchanged.
 */
export async function resolveCriteriaLabels(): Promise<AssessmentCriterion[]> {
  // GUSEC overlays wording from its Evaluation Criteria admin master. GTU
  // Ventures has not ported the Admin Masters module, so there is no master to
  // read and the compiled list is the answer — which is exactly what GUSEC
  // itself returns when that master has not been seeded.
  return ASSESSMENT_CRITERIA;
}

/** What the API serves to the form, so there is one definition of the criteria. */
export async function criteriaCatalogue() {
  return {
    criteria: await resolveCriteriaLabels(),
    maxTotal: MAX_TOTAL,
    /** Spelled out so the UI need not re-derive the weighting rule. */
    note: 'Each criterion is scored out of its max and contributes its weight percent of the total.',
    /** Where the wording came from, so the screen can say so. */
    labelsFrom: 'Evaluation Criteria master, falling back to the compiled list',
  };
}
