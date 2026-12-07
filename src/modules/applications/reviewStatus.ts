/**
 * The single review status a staff member sees, everywhere.
 *
 * The requirement is seven statuses — Pending, In Progress, Completed, Accepted,
 * Rejected, Incomplete, Hold — shown consistently on the review page, the queue,
 * the dashboard, the application details and the reports. They are not all the
 * same kind of thing: the first three say where the review process has got to,
 * and the last four are the outcome of the assessment. The database keeps them
 * apart for good reason (AssignmentStatus.ACCEPTED already means "the reviewer
 * accepted the assignment", which is a different fact from "the application was
 * accepted"), so the one status a person reads is derived here, in one place,
 * rather than assembled differently by each screen.
 *
 * Derivation is: the outcome if there is one, otherwise how far the review has
 * got. That makes the seven mutually exclusive, so the dashboard counts sum to
 * the number of assignments instead of double-counting.
 */

export const REVIEW_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'ACCEPTED',
  'REJECTED',
  'INCOMPLETE',
  'HOLD',
] as const;

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  PENDING: 'Pending',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  INCOMPLETE: 'Incomplete',
  HOLD: 'Hold',
};

export const REVIEW_STATUS_HELP: Record<ReviewStatus, string> = {
  PENDING: 'Assigned, with the review not yet started.',
  IN_PROGRESS: 'The reviewer has opened the review but not submitted it.',
  COMPLETED: 'Submitted, with no assessment outcome recorded.',
  ACCEPTED: 'Submitted and assessed as accepted.',
  REJECTED: 'Submitted and assessed as rejected.',
  INCOMPLETE: 'Submitted with a mandatory criterion left unscored.',
  HOLD: 'Submitted and held for now.',
};

/**
 * Named groups of statuses, for a filter that means a kind of work rather
 * than one status.
 *
 * The seven statuses partition into exactly the three lists the staff portal
 * navigates by, which is what these names are for:
 *
 *   outstanding  PENDING, IN_PROGRESS            - still to do
 *   FINISHED     COMPLETED, ACCEPTED, REJECTED, INCOMPLETE - review recorded
 *   HOLD         HOLD                            - parked
 *
 * FINISHED has to be a group because `deriveReviewStatus` reads the
 * assessment outcome before the assignment status, so a submitted review that
 * recorded a verdict is ACCEPTED or REJECTED and never COMPLETED. A
 * "Completed Reviews" list filtered to COMPLETED alone would therefore show
 * only the reviews whose reviewer left the outcome blank - close to none of
 * them.
 */
export const STATUS_GROUPS: Record<string, readonly ReviewStatus[]> = {
  FINISHED: ['COMPLETED', 'ACCEPTED', 'REJECTED', 'INCOMPLETE'],
  OUTSTANDING: ['PENDING', 'IN_PROGRESS'],
};

/**
 * A `status` filter resolved to the statuses it selects.
 *
 * Accepts one status, a group name, or a comma-separated mix of both, and
 * drops anything it does not recognise. An empty result means no status
 * filter, which is how a caller asks for everything.
 */
export function expandStatusFilter(value?: string | null): ReviewStatus[] {
  const out = new Set<ReviewStatus>();
  (value ?? '')
    .split(',')
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean)
    .forEach((token) => {
      const group = STATUS_GROUPS[token];
      if (group) {
        group.forEach((s) => out.add(s));
      } else if ((REVIEW_STATUSES as readonly string[]).includes(token)) {
        out.add(token as ReviewStatus);
      }
    });
  return [...out];
}

/** The shape the derivation needs; any row carrying these will do. */
export interface StatusSource {
  status?: string | null;
  assessmentResult?: string | null;
  reviewStartedAt?: Date | string | null;
  reviewCompletedAt?: Date | string | null;
}

/**
 * One status for one assignment.
 *
 * `REASSIGNED` deliberately maps to Pending: the row is a historical record of
 * work handed to somebody else, and the active assignment carries the live
 * status. Callers that list a queue filter on isActive, so these do not appear.
 */
export function deriveReviewStatus(row: StatusSource): ReviewStatus {
  const outcome = row.assessmentResult;
  if (outcome === 'ACCEPTED') return 'ACCEPTED';
  if (outcome === 'REJECTED') return 'REJECTED';
  if (outcome === 'INCOMPLETE') return 'INCOMPLETE';
  if (outcome === 'HOLD') return 'HOLD';

  const s = row.status ?? 'ASSIGNED';
  if (s === 'REVIEW_SUBMITTED' || s === 'REVIEW_COMPLETED') return 'COMPLETED';
  if (row.reviewCompletedAt) return 'COMPLETED';
  if (s === 'UNDER_REVIEW') return 'IN_PROGRESS';
  if (row.reviewStartedAt) return 'IN_PROGRESS';

  // ASSIGNED, ACCEPTED (the assignment accepted, not the application) and
  // REASSIGNED all mean no review work has happened yet.
  return 'PENDING';
}

/**
 * The assignment-level predicate for a requested status, for queries that cannot
 * derive in memory.
 *
 * Kept beside the derivation so the two cannot drift: a filter that selected a
 * different set from what the card counted is exactly the inconsistency the
 * requirement is complaining about.
 */
export function whereForStatus(status: string): Record<string, any> | null {
  const s = status.trim().toUpperCase();
  if (!(REVIEW_STATUSES as readonly string[]).includes(s)) return null;

  const outcomes = ['ACCEPTED', 'REJECTED', 'INCOMPLETE', 'HOLD'];
  if (outcomes.includes(s)) return { assessmentResult: s };

  const noOutcome = { assessmentResult: null };
  if (s === 'COMPLETED') {
    return {
      ...noOutcome,
      OR: [
        { status: { in: ['REVIEW_SUBMITTED', 'REVIEW_COMPLETED'] } },
        { reviewCompletedAt: { not: null } },
      ],
    };
  }
  if (s === 'IN_PROGRESS') {
    return {
      ...noOutcome,
      status: { notIn: ['REVIEW_SUBMITTED', 'REVIEW_COMPLETED'] },
      reviewCompletedAt: null,
      OR: [{ status: 'UNDER_REVIEW' }, { reviewStartedAt: { not: null } }],
    };
  }
  // PENDING
  return {
    ...noOutcome,
    status: { notIn: ['UNDER_REVIEW', 'REVIEW_SUBMITTED', 'REVIEW_COMPLETED'] },
    reviewStartedAt: null,
    reviewCompletedAt: null,
  };
}
