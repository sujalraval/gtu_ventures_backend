import { Prisma } from '@prisma/client';
import prisma from '../../lib/prisma';
import {
  REVIEW_STATUSES,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_HELP,
  deriveReviewStatus,
  expandStatusFilter,
  type ReviewStatus,
} from './reviewStatus';
import { ASSESSMENT_CRITERIA, MAX_TOTAL, resolveCriteriaLabels } from './assessmentCriteria';
import { effectiveSchemeColor } from '../schemes/scheme-colors';

/**
 * The staff member's own review workload: dashboard, queue and report.
 *
 * All three read the same assignments and the same derived status, in one pass,
 * so a card's number and the list it opens cannot disagree. That was the stated
 * problem — "Review Queue + Dashboard + Communications + Reports all use the same
 * application/review status data rather than showing separate or outdated
 * information" — and the way to guarantee it is to derive once rather than to
 * write the same rule in three places and hope.
 */

export interface QueueFilters {
  status?: string;
  from?: string;
  to?: string;
  applicationNo?: string;
  startupName?: string;
  /** A Scheme id. The dashboard's scheme bars link through on this. */
  scheme?: string;
  /** A Sector id - which is what `StartupApplication.mainSector` holds. */
  sector?: string;
  /** 'true' keeps only rows past their due date and still open. */
  overdue?: string | boolean;
  sort?: string;
  page?: number;
  pageSize?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Statuses that stop a due date mattering.
 *
 * Written out in three places before this, which is three chances for one of
 * them to decide that a rejected application is still overdue.
 */
const SETTLED_STATUSES: readonly string[] = ['COMPLETED', 'ACCEPTED', 'REJECTED', 'HOLD'];

/**
 * Past its due date and still open.
 *
 * One definition, because the dashboard's overdue count, the overdue flag on
 * a queue row and the overdue filter all have to agree. They were three
 * separate inline expressions, which is how a card comes to say five and the
 * list it opens to show four.
 */
const isOverdue = (
  row: { dueDate?: Date | string | null },
  status: string,
  now = Date.now(),
) => !!row.dueDate && new Date(row.dueDate).getTime() < now && !SETTLED_STATUSES.includes(status);

const dayRange = (from?: string, to?: string) => {
  const gte = from ? new Date(from) : null;
  const lte = to ? new Date(to) : null;
  if (gte && !Number.isNaN(gte.getTime())) gte.setHours(0, 0, 0, 0);
  if (lte && !Number.isNaN(lte.getTime())) lte.setHours(23, 59, 59, 999);
  const ok = (d: Date | null) => !!d && !Number.isNaN(d.getTime());
  if (!ok(gte) && !ok(lte)) return undefined;
  return { ...(ok(gte) ? { gte: gte as Date } : {}), ...(ok(lte) ? { lte: lte as Date } : {}) };
};

/** Only the columns the queue, the cards and the report actually show. */
const assignmentSelect = {
  id: true,
  applicationId: true,
  stage: true,
  status: true,
  priority: true,
  dueDate: true,
  remarks: true,
  reviewerId: true,
  reviewerName: true,
  assignedByName: true,
  reviewStartedAt: true,
  reviewCompletedAt: true,
  assessmentResult: true,
  assessmentScore: true,
  createdAt: true,
  updatedAt: true,
  application: {
    select: {
      id: true,
      applicationNo: true,
      startupName: true,
      mainSector: true,
      status: true,
      schemeId: true,
      createdAt: true,
      // For the row's hover preview. `fullName` is the person who filed the
      // application, which is the founder the preview wants: the founder
      // table hangs off Form B, and a queue row is usually at Form A, so
      // joining to it would be blank for most rows and cost a join to say so.
      fullName: true,
      designation: true,
      city: true,
      stage: true,
      problemStmt: true,
      solution: true,
      scheme: { select: { name: true } },
    },
  },
} satisfies Prisma.ApplicationAssignmentSelect;

/**
 * A long free-text answer reduced to one line for the hover preview.
 *
 * Problem and solution are paragraphs. The preview shows a sentence of each,
 * and cutting them here rather than in the browser keeps a page of 25 rows
 * from carrying several pages of prose it will never display.
 */
const oneLine = (value?: string | null, max = 180) => {
  const text = value?.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

type Row = Prisma.ApplicationAssignmentGetPayload<{ select: typeof assignmentSelect }>;

export class StaffReviewService {
  /** Every live assignment for one reviewer, with its derived status. */
  private static async load(reviewerId: string, filters: QueueFilters = {}) {
    const and: Prisma.ApplicationAssignmentWhereInput[] = [
      { reviewerId, isActive: true },
    ];

    const assigned = dayRange(filters.from, filters.to);
    if (assigned) and.push({ createdAt: assigned });

    if (filters.applicationNo?.trim()) {
      and.push({
        application: {
          applicationNo: { contains: filters.applicationNo.trim(), mode: 'insensitive' },
        },
      });
    }
    if (filters.startupName?.trim()) {
      and.push({
        application: {
          startupName: { contains: filters.startupName.trim(), mode: 'insensitive' },
        },
      });
    }
    if (filters.scheme?.trim()) {
      and.push({ application: { schemeId: filters.scheme.trim() } });
    }
    if (filters.sector?.trim()) {
      // mainSector is a String column holding the Sector id, so this is an
      // equality on the id the dashboard's bar carried, not on a name.
      and.push({ application: { mainSector: filters.sector.trim() } });
    }

    const rows = await prisma.applicationAssignment.findMany({
      where: { AND: and },
      select: assignmentSelect,
    });

    return rows.map((r) => ({ row: r, status: deriveReviewStatus(r) }));
  }

  /**
   * Sector ids resolved to sector names.
   *
   * `StartupApplication.mainSector` is a plain String column with no relation
   * to Sector, and what the application form stores in it is the sector's id.
   * Every admin screen compensates - `applications.service.ts` builds this
   * same map in three places and exposes `mainSectorName` - but the staff
   * queue returned the column raw, so My Reviews printed a uuid under the
   * startup name where it meant to print "Healthcare & Life Sciences".
   *
   * An id that no longer resolves returns null rather than itself, so the row
   * omits the line instead of showing a uuid to a reviewer. A value that is
   * not a uuid at all is passed through: applications predating the sector
   * master hold a typed-in name there, and that name is worth showing.
   */
  private static async sectorNames(ids: (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id?.trim()))];
    if (wanted.length === 0) return new Map<string, string | null>();

    const sectors = await prisma.sector.findMany({ select: { id: true, name: true } });
    const byId = new Map(sectors.map((s) => [s.id, s.name]));

    const isUuid = (v: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

    return new Map<string, string | null>(
      wanted.map((id) => [id, byId.get(id) ?? (isUuid(id) ? null : id)]),
    );
  }

  /** The remarks a reviewer left, which section 2 asks for by name. */
  private static async latestReviews(reviewerId: string, applicationIds: string[]) {
    if (applicationIds.length === 0) return new Map<string, any>();
    const reviews = await prisma.applicationReview.findMany({
      where: { reviewerId, applicationId: { in: applicationIds } },
      select: {
        applicationId: true,
        totalScore: true,
        comments: true,
        recommendation: true,
        assessmentResult: true,
        resultSource: true,
        overrideReason: true,
        ruleSuggestedResult: true,
        missingCriteria: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    const byApp = new Map<string, any>();
    reviews.forEach((r) => {
      if (!byApp.has(r.applicationId)) byApp.set(r.applicationId, r);
    });
    return byApp;
  }

  // ── Section 6: dashboard ──────────────────────────────────────────────────

  /**
   * The eight cards, each clickable through to its own filtered queue.
   *
   * Derived in one pass so the seven status counts sum to Total Assigned exactly.
   */
  static async dashboard(reviewerId: string, filters: QueueFilters = {}) {
    /**
     * The date range is a different kind of filter from the others.
     *
     * Scheme, sector and status say which assignments the whole dashboard is
     * about. The range says which slice of time the two "in period" figures
     * and the received/completed series cover - and nothing else, because the
     * standing counts are what this reviewer is holding right now. With a
     * thirty-day default, bounding those by it would quietly hide the older
     * open work a reviewer is furthest behind on, which is the opposite of
     * what a dashboard is for.
     */
    const { from: rangeFrom, to: rangeTo, ...standing } = filters;
    const loaded = await this.load(reviewerId, standing);

    const counts = new Map<ReviewStatus, number>(REVIEW_STATUSES.map((s) => [s, 0]));
    loaded.forEach((d) => counts.set(d.status, (counts.get(d.status) ?? 0) + 1));

    const now = Date.now();
    const overdue = loaded.filter((d) => isOverdue(d.row, d.status, now)).length;

    const scored = loaded
      .map((d) => d.row.assessmentScore)
      .filter((n): n is number => typeof n === 'number');

    // Assigned and completed by day, for the charts.
    const byDay = (pick: (r: Row) => Date | null) => {
      const m = new Map<string, number>();
      loaded.forEach((d) => {
        const at = pick(d.row);
        if (!at) return;
        const key = new Date(at).toISOString().slice(0, 10);
        m.set(key, (m.get(key) ?? 0) + 1);
      });
      return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, count]) => ({ date, count }));
    };

    // ── The selected period ───────────────────────────────────────────────
    const periodTo = rangeTo ? new Date(rangeTo) : new Date();
    const periodFrom = rangeFrom
      ? new Date(rangeFrom)
      : new Date(periodTo.getTime() - 29 * DAY_MS);
    periodFrom.setHours(0, 0, 0, 0);
    periodTo.setHours(23, 59, 59, 999);

    const within = (d: Date | string | null | undefined) => {
      if (!d) return false;
      const t = new Date(d).getTime();
      return t >= periodFrom.getTime() && t <= periodTo.getTime();
    };

    /**
     * Calendar days covered, counting both ends.
     *
     * Measured between the two start-of-days, because `periodTo` is pushed to
     * 23:59:59 for the comparison above. Taking the raw difference and adding
     * one counted that last fraction of a day as a whole one, so the default
     * thirty-day window described itself as thirty-one.
     */
    const periodDays =
      Math.round((new Date(periodTo).setHours(0, 0, 0, 0) - periodFrom.getTime()) / DAY_MS) + 1;

    const newInPeriod = loaded.filter((d) => within(d.row.createdAt)).length;
    const reviewedInPeriod = loaded.filter((d) => within(d.row.reviewCompletedAt)).length;

    /**
     * Received against completed, over one shared set of buckets.
     *
     * One series rather than the two the brief named, because a chart with
     * two lines needs one x axis: two independently built arrays can disagree
     * about which days exist, and the day one of them omits is drawn as if it
     * never happened. Every bucket in range is emitted even when both counts
     * are zero, for the same reason - a gap in a bar chart reads as no data
     * rather than as no work.
     *
     * Daily up to 31 days and weekly beyond, so a year does not become 365
     * bars two pixels wide.
     */
    const weekly = periodDays > 31;
    const toMonday = (d: Date) => {
      const x = new Date(d);
      x.setHours(0, 0, 0, 0);
      x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
      return x;
    };
    const bucketOf = (d: Date | string) => {
      const x = new Date(d);
      x.setHours(0, 0, 0, 0);
      return (weekly ? toMonday(x) : x).toISOString().slice(0, 10);
    };

    const receivedVsCompleted = (() => {
      const received = new Map<string, number>();
      const completed = new Map<string, number>();
      loaded.forEach((d) => {
        if (within(d.row.createdAt)) {
          const k = bucketOf(d.row.createdAt);
          received.set(k, (received.get(k) ?? 0) + 1);
        }
        if (within(d.row.reviewCompletedAt)) {
          const k = bucketOf(d.row.reviewCompletedAt as Date);
          completed.set(k, (completed.get(k) ?? 0) + 1);
        }
      });

      const out: Array<{ bucket: string; received: number; completed: number }> = [];
      const cursor = weekly ? toMonday(periodFrom) : new Date(periodFrom);
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() <= periodTo.getTime()) {
        const k = cursor.toISOString().slice(0, 10);
        out.push({ bucket: k, received: received.get(k) ?? 0, completed: completed.get(k) ?? 0 });
        cursor.setDate(cursor.getDate() + (weekly ? 7 : 1));
      }
      return out;
    })();

    // ── Breakdowns ────────────────────────────────────────────────────────
    // Every row lands in exactly one bucket of each breakdown, including the
    // rows with nothing to say, so the bars sum to the total assigned rather
    // than to however many rows happened to be complete. That is the
    // reconciliation the brief asks for, and it is asserted below rather than
    // claimed.
    const sectorMap = await this.sectorNames(loaded.map((d) => d.row.application?.mainSector));

    const tally = (
      pick: (d: (typeof loaded)[number]) => { id: string | null; name: string; color?: string },
    ) => {
      const m = new Map<
        string,
        { id: string | null; name: string; color?: string; count: number }
      >();
      loaded.forEach((d) => {
        const { id, name, color } = pick(d);
        const key = id ?? `name:${name}`;
        const cur = m.get(key) ?? { id, name, color, count: 0 };
        cur.count += 1;
        m.set(key, cur);
      });
      return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    };

    const byScheme = tally((d) => ({
      id: d.row.application?.schemeId ?? null,
      name: d.row.application?.scheme?.name ?? 'Unspecified',
      color: effectiveSchemeColor(
        d.row.application?.schemeId ?? '',
      ),
    }));

    const bySector = tally((d) => {
      const raw = d.row.application?.mainSector?.trim() || '';
      const resolved = raw ? (sectorMap.get(raw) ?? null) : null;
      // An id that resolved is clickable; one that no longer exists is not,
      // and is pooled rather than shown as a uuid.
      return resolved
        ? { id: raw, name: resolved }
        : { id: null, name: raw ? 'Unknown sector' : 'Unspecified' };
    });

    const sum = (rows: Array<{ count: number }>) => rows.reduce((n, r) => n + r.count, 0);

    // ── Needs attention ──────────────────────────────────────────────────
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const attentionRows = loaded
      .filter((d) => !!d.row.dueDate && !SETTLED_STATUSES.includes(d.status))
      .map((d) => ({ d, due: new Date(d.row.dueDate as Date) }))
      .filter(({ due }) => due.getTime() <= endOfToday.getTime())
      .sort((a, b) => a.due.getTime() - b.due.getTime());

    const attentionPage = Math.max(1, Number(filters.page) || 1);
    const attentionPageSize = Math.min(100, Math.max(1, Number(filters.pageSize) || 10));
    const attentionSlice = attentionRows.slice(
      (attentionPage - 1) * attentionPageSize,
      attentionPage * attentionPageSize,
    );

    return {
      generatedAt: new Date().toISOString(),
      totalAssigned: loaded.length,
      cards: [
        { key: 'total', label: 'Total Assigned', count: loaded.length, filter: {} },
        ...REVIEW_STATUSES.map((s) => ({
          key: s.toLowerCase(),
          status: s,
          label: REVIEW_STATUS_LABELS[s],
          help: REVIEW_STATUS_HELP[s],
          count: counts.get(s) ?? 0,
          filter: { status: s },
        })),
      ],
      /** Proof of the invariant, for the screen to show if it wants. */
      statusesSumToTotal:
        REVIEW_STATUSES.reduce((n, s) => n + (counts.get(s) ?? 0), 0) === loaded.length,
      overdue,
      charts: {
        statusDistribution: REVIEW_STATUSES.map((s) => ({
          status: s,
          label: REVIEW_STATUS_LABELS[s],
          count: counts.get(s) ?? 0,
        })),
        assignedByDate: byDay((r) => r.createdAt),
        completedByDate: byDay((r) => r.reviewCompletedAt),
        /** The two above, on one shared axis, bounded by the period. */
        receivedVsCompleted,
        receivedVsCompletedGranularity: weekly ? ('weekly' as const) : ('daily' as const),
        scoreDistribution: (() => {
          const buckets = [0, 20, 40, 60, 80];
          return buckets.map((lo, i) => {
            const hi = i === buckets.length - 1 ? 100 : buckets[i + 1];
            return {
              band: `${lo}–${hi}`,
              count: scored.filter((n) => n >= lo && (i === buckets.length - 1 ? n <= hi : n < hi)).length,
            };
          });
        })(),
      },
      averageScore: scored.length
        ? Math.round((scored.reduce((a, b) => a + b, 0) / scored.length) * 10) / 10
        : null,
      maxScore: MAX_TOTAL,

      // ── The summary the dashboard reads ─────────────────────────────────

      /** Which slice of time the two "in period" figures below cover. */
      period: {
        from: periodFrom.toISOString(),
        to: periodTo.toISOString(),
        /** So the screen labels the period the server actually used. */
        days: periodDays,
        explicit: !!(rangeFrom || rangeTo),
      },

      /**
       * Six figures, each with the queue filter that reproduces it.
       *
       * They overlap on purpose - an application can be both pending and
       * overdue - so unlike the status cards they are not meant to sum to
       * anything, and no invariant is claimed for them. The status counts
       * above remain the set that reconciles.
       */
      kpis: {
        assigned: { label: 'Assigned to me', value: loaded.length, filter: {} },
        newInPeriod: {
          label: 'New in period',
          value: newInPeriod,
          filter: {
            from: periodFrom.toISOString().slice(0, 10),
            to: periodTo.toISOString().slice(0, 10),
          },
        },
        pending: {
          label: 'Pending',
          value: counts.get('PENDING') ?? 0,
          filter: { status: 'PENDING' },
        },
        overdue: {
          label: 'Overdue',
          value: overdue,
          tone: 'danger' as const,
          filter: { overdue: 'true' },
        },
        reviewedInPeriod: {
          label: 'Reviewed in period',
          value: reviewedInPeriod,
          filter: { status: 'FINISHED' },
        },
        averageScore: {
          label: 'Average score',
          value: scored.length
            ? Math.round((scored.reduce((a, b) => a + b, 0) / scored.length) * 10) / 10
            : null,
          outOf: MAX_TOTAL,
          filter: {},
        },
      },

      byScheme,
      bySector,

      /**
       * The server's own arithmetic, checked rather than asserted.
       *
       * Both breakdowns put every loaded row in exactly one bucket, so both
       * sums equal the total. If one of these ever came back false the screen
       * should say so instead of drawing bars that quietly omit rows.
       */
      reconciles: {
        statusSumMatchesTotal:
          REVIEW_STATUSES.reduce((n, s) => n + (counts.get(s) ?? 0), 0) === loaded.length,
        schemeSumMatchesTotal: sum(byScheme) === loaded.length,
        sectorSumMatchesTotal: sum(bySector) === loaded.length,
      },

      /**
       * The scheme and sector values this reviewer actually has work in.
       *
       * Not every scheme in the database: a dropdown that offers a programme
       * the reviewer holds nothing in is a filter whose only outcome is an
       * empty screen.
       */
      options: {
        schemes: byScheme
          .filter((s) => s.id)
          .map((s) => ({ id: s.id as string, name: s.name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        sectors: bySector
          .filter((s) => s.id)
          .map((s) => ({ id: s.id as string, name: s.name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      },

      /** Overdue, or due today - soonest due first. */
      attention: {
        total: attentionRows.length,
        page: attentionPage,
        pageSize: attentionPageSize,
        items: attentionSlice.map(({ d, due }) => {
          const dueDay = new Date(due);
          dueDay.setHours(0, 0, 0, 0);
          return {
            assignmentId: d.row.id,
            applicationId: d.row.applicationId,
            applicationNo: d.row.application?.applicationNo ?? null,
            startupName: d.row.application?.startupName ?? '',
            schemeName: d.row.application?.scheme?.name ?? null,
            schemeColor: effectiveSchemeColor(
              d.row.application?.schemeId ?? '',
            ),
            sector: d.row.application?.mainSector
              ? (sectorMap.get(d.row.application.mainSector) ?? null)
              : null,
            dueDate: d.row.dueDate,
            /** 0 means due today; the screen need not do date arithmetic. */
            daysLate: Math.round((startOfToday.getTime() - dueDay.getTime()) / DAY_MS),
            reviewStatus: d.status,
            reviewStatusLabel: REVIEW_STATUS_LABELS[d.status],
            action:
              d.status === 'PENDING'
                ? 'START_REVIEW'
                : d.status === 'IN_PROGRESS'
                  ? 'CONTINUE_REVIEW'
                  : 'VIEW_ASSESSMENT',
          };
        }),
      },
    };
  }

  /**
   * The programmes and sectors this reviewer has work in.
   *
   * Its own call rather than a field on the queue response: the queue is
   * filtered, so deriving the options from it would shrink the dropdown to
   * whatever is already selected and leave no way back. Unfiltered by
   * design, and cheap - one pass over the reviewer's own assignments.
   */
  static async filterOptions(reviewerId: string) {
    const loaded = await this.load(reviewerId, {});
    const sectorMap = await this.sectorNames(
      loaded.map((d) => d.row.application?.mainSector),
    );

    const schemes = new Map<string, string>();
    const sectors = new Map<string, string>();
    loaded.forEach((d) => {
      const schemeId = d.row.application?.schemeId;
      if (schemeId) {
        schemes.set(schemeId, d.row.application?.scheme?.name ?? 'Unnamed program');
      }
      const raw = d.row.application?.mainSector?.trim();
      const name = raw ? sectorMap.get(raw) : null;
      // Only a value that can be filtered on: an id that no longer resolves
      // would be a dropdown entry that selects nothing.
      if (raw && name) sectors.set(raw, name);
    });

    const sorted = (m: Map<string, string>) =>
      [...m.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name));

    return { schemes: sorted(schemes), sectors: sorted(sectors) };
  }

  // ── Section 4: the queue ──────────────────────────────────────────────────

  static async queue(reviewerId: string, filters: QueueFilters = {}) {
    const loaded = await this.load(reviewerId, filters);

    // One status, a group name such as FINISHED, or a comma-separated mix.
    // Expanded in one place so an exported report cannot select a different
    // set from the list it was exported from.
    const wanted = expandStatusFilter(filters.status);
    const byStatus =
      wanted.length > 0 ? loaded.filter((d) => wanted.includes(d.status)) : loaded;

    /**
     * Overdue as a filter, not only as a flag on a row.
     *
     * The dashboard's overdue figure had nothing to link to: it opened the
     * unfiltered queue, so clicking "5 reviews past the due date" showed all
     * of them and the reviewer had to find the five. Derived here from the
     * same predicate the count uses, so the number and the list agree.
     */
    const overdueWanted = String(filters.overdue ?? '').toLowerCase();
    const asked = overdueWanted === 'true' || overdueWanted === '1';
    const nowTs = Date.now();
    const matched = asked ? byStatus.filter((d) => isOverdue(d.row, d.status, nowTs)) : byStatus;

    const sorted = [...matched].sort((a, b) => {
      const t = (d: Date | null | undefined) => (d ? new Date(d).getTime() : 0);
      switch (filters.sort) {
        case 'oldest_assigned':
          return t(a.row.createdAt) - t(b.row.createdAt);
        case 'recently_updated':
          return t(b.row.updatedAt) - t(a.row.updatedAt);
        case 'due_date':
          // Nothing due sorts last rather than first, where a 0 would put it.
          return (t(a.row.dueDate) || Infinity) - (t(b.row.dueDate) || Infinity);
        case 'newest_assigned':
        default:
          return t(b.row.createdAt) - t(a.row.createdAt);
      }
    });

    const page = Math.max(1, Number(filters.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(filters.pageSize) || 25));
    const slice = sorted.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);

    const [reviews, sectors] = await Promise.all([
      this.latestReviews(
        reviewerId,
        slice.map((d) => d.row.applicationId),
      ),
      this.sectorNames(slice.map((d) => d.row.application?.mainSector)),
    ]);

    const now = Date.now();
    return {
      total: matched.length,
      page,
      pageSize,
      items: slice.map((d) => {
        const r = d.row;
        const review = reviews.get(r.applicationId);
        return {
          assignmentId: r.id,
          applicationId: r.applicationId,
          applicationNo: r.application?.applicationNo ?? null,
          startupName: r.application?.startupName ?? '',
          sector: r.application?.mainSector
            ? (sectors.get(r.application.mainSector) ?? null)
            : null,
          stage: r.stage,
          // ── The row's hover preview ──────────────────────────────────────
          founderName: r.application?.fullName ?? null,
          founderDesignation: r.application?.designation ?? null,
          city: r.application?.city ?? null,
          schemeName: r.application?.scheme?.name ?? null,
          /** Resolved server-side, so every screen tags it the same colour. */
          schemeColor: effectiveSchemeColor(
            r.application?.schemeId ?? '',
          ),
          startupStage: r.application?.stage ?? null,
          submittedDate: r.application?.createdAt ?? null,
          problem: oneLine(r.application?.problemStmt),
          solution: oneLine(r.application?.solution),
          assignedDate: r.createdAt,
          assignedBy: r.assignedByName,
          dueDate: r.dueDate,
          isOverdue: isOverdue(r, d.status, now),
          reviewStartDate: r.reviewStartedAt,
          reviewCompletionDate: r.reviewCompletedAt,
          reviewStatus: d.status,
          reviewStatusLabel: REVIEW_STATUS_LABELS[d.status],
          assessmentScore: r.assessmentScore ?? review?.totalScore ?? null,
          assessmentPercent:
            MAX_TOTAL > 0 && (r.assessmentScore ?? review?.totalScore) != null
              ? Math.round((((r.assessmentScore ?? review.totalScore) as number) / MAX_TOTAL) * 1000) / 10
              : null,
          assessmentResult: r.assessmentResult ?? null,
          resultSource: review?.resultSource ?? null,
          ruleSuggestedResult: review?.ruleSuggestedResult ?? null,
          overrideReason: review?.overrideReason ?? null,
          missingCriteria: review?.missingCriteria ?? [],
          recommendation: review?.recommendation ?? null,
          remarks: review?.comments ?? r.remarks ?? null,
          reviewerName: r.reviewerName,
          priority: r.priority,
          lastUpdated: r.updatedAt,
          /** Which action the row offers, so the UI need not re-derive it. */
          action:
            d.status === 'PENDING'
              ? 'START_REVIEW'
              : d.status === 'IN_PROGRESS'
                ? 'CONTINUE_REVIEW'
                : 'VIEW_ASSESSMENT',
        };
      }),
    };
  }

  // ── Section 9: the staff member's own report ──────────────────────────────

  /**
   * Every field the report asks for, unpaginated, for export.
   *
   * Capped rather than unbounded: a reviewer with thousands of assignments would
   * otherwise build a response nothing can render, and a silent truncation is
   * worse than a stated one.
   */
  static async report(reviewerId: string, filters: QueueFilters = {}) {
    const loaded = await this.load(reviewerId, filters);
    // One status, a group name such as FINISHED, or a comma-separated mix.
    // Expanded in one place so an exported report cannot select a different
    // set from the list it was exported from.
    const wanted = expandStatusFilter(filters.status);
    const matched =
      wanted.length > 0 ? loaded.filter((d) => wanted.includes(d.status)) : loaded;

    const CAP = 2000;
    const rows = matched.slice(0, CAP);
    const reviews = await this.latestReviews(reviewerId, rows.map((d) => d.row.applicationId));

    const now = Date.now();
    const days = (from: Date | string, to: number) =>
      Math.max(0, Math.round(((to - new Date(from).getTime()) / 86_400_000) * 10) / 10);

    const counts = new Map<ReviewStatus, number>(REVIEW_STATUSES.map((s) => [s, 0]));
    matched.forEach((d) => counts.set(d.status, (counts.get(d.status) ?? 0) + 1));

    return {
      generatedAt: new Date().toISOString(),
      total: matched.length,
      truncated: matched.length > CAP,
      cap: CAP,
      performance: {
        totalAssigned: matched.length,
        ...Object.fromEntries(REVIEW_STATUSES.map((s) => [s.toLowerCase(), counts.get(s) ?? 0])),
      },
      columns: [
        { key: 'applicationNo', label: 'Application ID' },
        { key: 'startupName', label: 'Startup / Applicant' },
        { key: 'assignedDate', label: 'Assigned Date', type: 'date' },
        { key: 'reviewStartDate', label: 'Review Date', type: 'date' },
        { key: 'reviewCompletionDate', label: 'Completion Date', type: 'date' },
        { key: 'assessmentScore', label: 'Assessment Score', type: 'number' },
        { key: 'assessmentResult', label: 'Assessment Result' },
        { key: 'reviewStatusLabel', label: 'Review Status' },
        { key: 'reviewerName', label: 'Reviewer' },
        { key: 'pendingDays', label: 'Pending (days)', type: 'number' },
        { key: 'remarks', label: 'Remarks' },
      ],
      rows: rows.map((d) => {
        const r = d.row;
        const review = reviews.get(r.applicationId);
        const settled = SETTLED_STATUSES.includes(d.status);
        return {
          applicationNo: r.application?.applicationNo ?? r.applicationId,
          startupName: r.application?.startupName ?? '',
          assignedDate: r.createdAt,
          reviewStartDate: r.reviewStartedAt,
          reviewCompletionDate: r.reviewCompletedAt,
          assessmentScore: r.assessmentScore ?? review?.totalScore ?? null,
          assessmentResult: r.assessmentResult ?? null,
          reviewStatus: d.status,
          reviewStatusLabel: REVIEW_STATUS_LABELS[d.status],
          reviewerName: r.reviewerName,
          // Days it has been waiting; for finished work, how long it took.
          pendingDays: settled
            ? r.reviewCompletedAt
              ? days(r.createdAt, new Date(r.reviewCompletedAt).getTime())
              : null
            : days(r.createdAt, now),
          remarks: review?.comments ?? r.remarks ?? null,
        };
      }),
    };
  }

  /**
   * Section 3: the criteria, served so the form has one definition to read.
   *
   * The wording comes from the Evaluation Criteria master where an
   * administrator has set one, and from the compiled list otherwise. The
   * weights do not: see `resolveCriteriaLabels`.
   */
  static async criteria() {
    return {
      criteria: await resolveCriteriaLabels(),
      maxTotal: MAX_TOTAL,
      statuses: REVIEW_STATUSES.map((s) => ({
        status: s,
        label: REVIEW_STATUS_LABELS[s],
        help: REVIEW_STATUS_HELP[s],
      })),
    };
  }
}

export default StaffReviewService;
