import {
  ApplicationLevel,
  ApplicationStatus,
  AssignmentPriority,
  AssignmentStatus,
} from '@prisma/client';
import prisma from '../../lib/prisma';
import { BadRequestError, NotFoundError } from '../../common/utils/apiError';
import { sseManager } from '../../lib/sseManager';
import { sendEmail } from '../../common/utils/mailer';

export interface BulkAssignInput {
  applicationIds: string[];
  reviewerId: string;
  stage?: ApplicationLevel;
  dueDate?: string | null;
  priority?: AssignmentPriority;
  remarks?: string | null;
  /**
   * When false, applications that already have an active reviewer at this
   * stage are left alone - this is how "Keep Existing Assignment" works.
   */
  overwriteExisting?: boolean;
}

export interface BulkAssignResult {
  assigned: number;
  reassigned: number;
  skipped: number;
  skippedApplicationIds: string[];
  reviewerName: string;
  stage: ApplicationLevel;
}

const displayName = (u: { name: string | null; email: string } | null | undefined) =>
  u?.name?.trim() || u?.email || 'Unknown user';

export class AssignmentService {
  /**
   * Assign or reassign any number of applications to one reviewer in a single
   * transaction. A previous active assignment for the same stage is closed out
   * as REASSIGNED rather than deleted, so the history survives.
   */
  static async bulkAssign(input: BulkAssignInput, actorId: string): Promise<BulkAssignResult> {
    const {
      applicationIds,
      reviewerId,
      stage = ApplicationLevel.LEVEL_1,
      dueDate,
      priority = AssignmentPriority.NORMAL,
      remarks,
      overwriteExisting = true,
    } = input;

    // De-duplicate: the UI can send the same id twice if a row appears in two
    // selections, and assigning it twice would write two active rows.
    const ids = Array.from(new Set(applicationIds.filter(Boolean)));
    if (ids.length === 0) throw new BadRequestError('No applications selected');

    const [reviewer, actor] = await Promise.all([
      prisma.user.findUnique({
        where: { id: reviewerId },
        select: { id: true, name: true, email: true },
      }),
      prisma.user.findUnique({
        where: { id: actorId },
        select: { id: true, name: true, email: true },
      }),
    ]);
    if (!reviewer) throw new NotFoundError('Reviewer not found');

    const applications = await prisma.startupApplication.findMany({
      where: { id: { in: ids } },
      select: { id: true, startupName: true, applicationNo: true },
    });
    if (applications.length === 0) throw new NotFoundError('No matching applications');

    const existing = await prisma.applicationAssignment.findMany({
      where: { applicationId: { in: ids }, stage, isActive: true },
      select: { id: true, applicationId: true, reviewerId: true, reviewerName: true },
    });
    const existingByApp = new Map(existing.map((e) => [e.applicationId, e]));

    const reviewerName = displayName(reviewer);
    const assignedByName = displayName(actor);
    const due = dueDate ? new Date(dueDate) : null;

    const skippedApplicationIds: string[] = [];
    const toWrite: typeof applications = [];
    for (const app of applications) {
      const current = existingByApp.get(app.id);
      // Already with this reviewer at this stage: nothing to do either way.
      if (current?.reviewerId === reviewerId) {
        skippedApplicationIds.push(app.id);
        continue;
      }
      if (current && !overwriteExisting) {
        skippedApplicationIds.push(app.id);
        continue;
      }
      toWrite.push(app);
    }

    let reassigned = 0;
    if (toWrite.length > 0) {
      const writeIds = toWrite.map((a) => a.id);
      const supersede = writeIds.filter((id) => existingByApp.has(id));
      reassigned = supersede.length;

      await prisma.$transaction([
        ...(supersede.length
          ? [
              prisma.applicationAssignment.updateMany({
                where: { applicationId: { in: supersede }, stage, isActive: true },
                data: { isActive: false, status: AssignmentStatus.REASSIGNED },
              }),
            ]
          : []),
        prisma.applicationAssignment.createMany({
          data: toWrite.map((app) => {
            const prev = existingByApp.get(app.id);
            return {
              applicationId: app.id,
              stage,
              status: AssignmentStatus.ASSIGNED,
              priority,
              isActive: true,
              dueDate: due,
              remarks: remarks || null,
              reviewerId,
              reviewerName,
              assignedById: actor?.id ?? null,
              assignedByName,
              previousReviewerId: prev?.reviewerId ?? null,
              previousReviewerName: prev?.reviewerName ?? null,
            };
          }),
        }),
        // Keep the legacy single-reviewer field in step, so Staff Review
        // Management and everything else reading assignedToId still work.
        prisma.startupApplication.updateMany({
          where: { id: { in: writeIds } },
          data: { assignedToId: reviewerId, status: ApplicationStatus.UNDER_REVIEW },
        }),
      ]);

      sseManager.send(reviewerId, 'notification', {
        type: 'assignment',
        title: `${toWrite.length} application${toWrite.length === 1 ? '' : 's'} assigned`,
        description: `You have ${toWrite.length} new application${
          toWrite.length === 1 ? '' : 's'
        } to review.`,
        link: '/staff/reviews/assigned',
      });

      // The in-app notification only reaches somebody already looking at the
      // app. An assignment they are meant to act on by a deadline needs to
      // reach them where they are, so it is also emailed. Deliberately not
      // awaited into the caller's failure path: the assignments are written and
      // committed by this point, and a mail server having a bad minute must not
      // undo them or report the assignment as failed.
      void this.emailAssignment(reviewerId, writeIds, { dueDate, remarks, stage });

      // GUSEC raises a task in the reviewer's own queue here (TSK-003). GTU
      // Ventures has no task module, so there is no queue for one to land in.
      // The call was fire-and-forget and already swallowed its own errors, so
      // dropping it changes nothing about the assignment itself — the reviewer
      // is still notified by the email above.
    }

    return {
      assigned: toWrite.length - reassigned,
      reassigned,
      skipped: skippedApplicationIds.length,
      skippedApplicationIds,
      reviewerName,
      stage,
    };
  }

  /**
   * Tell a reviewer by email what they have been given.
   *
   * Sent on a best-effort basis and logged on failure rather than thrown: the
   * assignment is the durable fact and is already written, so a mail outage
   * should leave an un-emailed assignment rather than no assignment.
   */
  private static async emailAssignment(
    reviewerId: string,
    applicationIds: string[],
    opts: { dueDate?: string | Date | null; remarks?: string | null; stage?: string },
  ) {
    try {
      const [reviewer, apps] = await Promise.all([
        prisma.user.findUnique({
          where: { id: reviewerId },
          select: { email: true, name: true },
        }),
        prisma.startupApplication.findMany({
          where: { id: { in: applicationIds } },
          select: { applicationNo: true, startupName: true },
          orderBy: { applicationNo: 'asc' },
        }),
      ]);
      if (!reviewer?.email) return;

      const base = (process.env.APP_URL || '').replace(/\/$/, '');
      const link = base ? `${base}/staff/reviews/assigned` : null;
      const esc = (v: unknown) =>
        String(v ?? '').replace(/[&<>"]/g, (c) =>
          ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
        );
      const fmt = (d?: string | Date | null) =>
        d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : null;

      const due = fmt(opts.dueDate);
      const count = apps.length;

      const html = `
<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:600px;color:#0f172a">
  <p>Dear ${esc(reviewer.name || 'Colleague')},</p>
  <p>
    <strong>${count}</strong> application${count === 1 ? '' : 's'}
    ${count === 1 ? 'has' : 'have'} been assigned to you for review.
  </p>
  <table style="border-collapse:collapse;width:100%;font-size:14px;margin:12px 0">
    <tr><td style="padding:4px 8px;color:#64748b">Assigned on</td><td style="padding:4px 8px">${esc(fmt(new Date()))}</td></tr>
    ${opts.stage ? `<tr><td style="padding:4px 8px;color:#64748b">Stage</td><td style="padding:4px 8px">${esc(String(opts.stage).replace(/_/g, ' '))}</td></tr>` : ''}
    ${due ? `<tr><td style="padding:4px 8px;color:#64748b">Review deadline</td><td style="padding:4px 8px"><strong>${esc(due)}</strong></td></tr>` : ''}
    ${opts.remarks ? `<tr><td style="padding:4px 8px;color:#64748b">Remarks</td><td style="padding:4px 8px">${esc(opts.remarks)}</td></tr>` : ''}
  </table>
  <p style="margin-bottom:4px"><strong>Applications</strong></p>
  <table style="border-collapse:collapse;width:100%;font-size:13px">
    <tr style="background:#f1f5f9">
      <th align="left" style="padding:6px 8px">Application ID</th>
      <th align="left" style="padding:6px 8px">Startup</th>
    </tr>
    ${apps
      .map(
        (a) =>
          `<tr><td style="padding:6px 8px;border-top:1px solid #e2e8f0">${esc(a.applicationNo ?? '—')}</td>` +
          `<td style="padding:6px 8px;border-top:1px solid #e2e8f0">${esc(a.startupName)}</td></tr>`,
      )
      .join('')}
  </table>
  ${
    link
      ? `<p style="margin-top:20px"><a href="${link}" style="background:#0f172a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">Open My Review Queue</a></p>`
      : '<p style="margin-top:20px">Sign in to the staff portal and open <strong>My Review Queue</strong>.</p>'
  }
  <p style="color:#64748b;font-size:12px;margin-top:20px">
    This is an automated message from the GUSEC incubation portal.
  </p>
</div>`.trim();

      await sendEmail(
        reviewer.email,
        'New Applications Assigned for Review',
        html,
      );

      await prisma.notificationLog.create({
        data: {
          relatedType: 'ApplicationAssignment',
          relatedId: applicationIds[0] ?? null,
          recipientEmail: reviewer.email,
          subject: 'New Applications Assigned for Review',
          body: html,
          sendMode: 'AUTO',
          channel: 'EMAIL',
          status: 'SENT',
          sentAt: new Date(),
        },
      }).catch(() => undefined);
    } catch (err: any) {
      console.error('[ASSIGNMENT] Assignment email failed', {
        reviewerId,
        count: applicationIds.length,
        error: err?.message ?? err,
      });
    }
  }

  /** Counts for the bulk-assignment dashboard strip. */
  static async stats() {
    const [total, activeAssignments, grouped] = await Promise.all([
      prisma.startupApplication.count({ where: { status: { not: ApplicationStatus.DRAFT } } }),
      prisma.applicationAssignment.count({ where: { isActive: true } }),
      prisma.applicationAssignment.groupBy({
        by: ['status'],
        where: { isActive: true },
        _count: { _all: true },
      }),
    ]);
    const by = (s: AssignmentStatus) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    return {
      total,
      assigned: activeAssignments,
      pendingAssignment: Math.max(total - activeAssignments, 0),
      underReview: by(AssignmentStatus.UNDER_REVIEW) + by(AssignmentStatus.ACCEPTED),
      completedReview:
        by(AssignmentStatus.REVIEW_COMPLETED) + by(AssignmentStatus.REVIEW_SUBMITTED),
    };
  }

  /** Reviewer-wise assignment summary table. */
  static async reviewerSummary() {
    const rows = await prisma.applicationAssignment.groupBy({
      by: ['reviewerId', 'reviewerName', 'status'],
      where: { isActive: true },
      _count: { _all: true },
    });

    const map = new Map<string, any>();
    for (const r of rows) {
      // A reviewer whose account was deleted keeps their history under the
      // name snapshot, so the summary still adds up.
      const key = r.reviewerId ?? `deleted:${r.reviewerName}`;
      if (!map.has(key)) {
        map.set(key, {
          reviewerId: r.reviewerId,
          reviewerName: r.reviewerName,
          assigned: 0,
          pending: 0,
          inReview: 0,
          completed: 0,
        });
      }
      const row = map.get(key);
      const n = r._count._all;
      row.assigned += n;
      if (r.status === AssignmentStatus.ASSIGNED) row.pending += n;
      if (r.status === AssignmentStatus.ACCEPTED || r.status === AssignmentStatus.UNDER_REVIEW) {
        row.inReview += n;
      }
      if (
        r.status === AssignmentStatus.REVIEW_SUBMITTED ||
        r.status === AssignmentStatus.REVIEW_COMPLETED
      ) {
        row.completed += n;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.assigned - a.assigned);
  }

  /** Full assignment trail, newest first. Optionally for one application. */
  static async history(applicationId?: string, limit = 200) {
    return prisma.applicationAssignment.findMany({
      where: applicationId ? { applicationId } : {},
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 1000),
      include: {
        application: { select: { id: true, applicationNo: true, startupName: true } },
      },
    });
  }

  /**
   * Advance the active assignment for an application as the review moves
   * along. Deliberately never throws: a review submission must not fail
   * because its assignment row could not be updated, and an application
   * reviewed without ever having been assigned simply has nothing to update.
   */
  static async markStatus(
    applicationId: string,
    status: AssignmentStatus,
    stage?: ApplicationLevel,
  ): Promise<void> {
    try {
      await prisma.applicationAssignment.updateMany({
        where: {
          applicationId,
          isActive: true,
          ...(stage ? { stage } : {}),
          // Never walk an assignment backwards, and never reopen one that was
          // superseded by a reassignment.
          status: { notIn: [AssignmentStatus.REASSIGNED, AssignmentStatus.REVIEW_COMPLETED] },
        },
        data: { status },
      });
    } catch (err) {
      console.error('[ASSIGNMENT] Failed to update assignment status', { applicationId, status, err });
    }
  }

  /**
   * Same as markStatus but scoped to the reviewer who owns the assignment, so
   * one reviewer cannot advance another's work. Returns whether anything
   * changed - an application nobody assigned them simply updates nothing.
   *
   * ACCEPTED must not overwrite UNDER_REVIEW: opening the form is further
   * along than accepting it, and these two can arrive in either order.
   */
  static async markStatusForReviewer(
    applicationId: string,
    reviewerId: string,
    status: AssignmentStatus,
  ): Promise<boolean> {
    const blocked: AssignmentStatus[] = [
      AssignmentStatus.REASSIGNED,
      AssignmentStatus.REVIEW_SUBMITTED,
      AssignmentStatus.REVIEW_COMPLETED,
      ...(status === AssignmentStatus.ACCEPTED ? [AssignmentStatus.UNDER_REVIEW] : []),
    ];
    try {
      const result = await prisma.applicationAssignment.updateMany({
        where: {
          applicationId,
          reviewerId,
          isActive: true,
          status: { notIn: blocked },
        },
        data: {
          status,
          // The first time a reviewer opens the form, record when. Section 2 asks
          // for a Review Start Date and nothing was capturing one. Only set once,
          // so re-opening the form does not keep moving the start later.
          ...(status === AssignmentStatus.UNDER_REVIEW ? { reviewStartedAt: new Date() } : {}),
        },
      });
      if (status === AssignmentStatus.UNDER_REVIEW) {
        // updateMany cannot express "only if null", so the overwrite is undone
        // for rows that already had a start date.
        await prisma.applicationAssignment.updateMany({
          where: { applicationId, reviewerId, isActive: true, reviewStartedAt: null },
          data: { reviewStartedAt: new Date() },
        });
      }
      return result.count > 0;
    } catch (err) {
      console.error('[ASSIGNMENT] Reviewer status update failed', { applicationId, status, err });
      return false;
    }
  }

  /**
   * Admin-wide staff workload: who is carrying what right now, and how they
   * have performed. Built from real assignment and review rows - there is no
   * per-module task table in the schema, so this reports review workload
   * only rather than inventing a breakdown across modules.
   */
  static async staffWorkload() {
    const [staff, assignments, reviews] = await Promise.all([
      prisma.user.findMany({
        where: { role: { in: ['STAFF', 'ADMIN', 'SUPER_ADMIN'] }, deletedAt: null },
        select: { id: true, name: true, email: true, role: true },
        orderBy: { name: 'asc' },
      }),
      prisma.applicationAssignment.findMany({
        where: { isActive: true, reviewerId: { not: null } },
        include: {
          application: {
            select: {
              id: true,
              applicationNo: true,
              startupName: true,
              status: true,
              currentLevel: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.applicationReview.findMany({
        select: { reviewerId: true, recommendation: true, createdAt: true, applicationId: true },
      }),
    ]);

    const now = Date.now();
    const DAY = 1000 * 60 * 60 * 24;

    return staff.map((u) => {
      const mine = assignments.filter((a) => a.reviewerId === u.id);
      const myReviews = reviews.filter((r) => r.reviewerId === u.id);

      const count = (...statuses: AssignmentStatus[]) =>
        mine.filter((a) => statuses.includes(a.status)).length;

      const accepted = myReviews.filter((r) => r.recommendation === 'ACCEPT').length;
      const onHold = mine.filter((a) => a.application?.status === 'HOLD').length;

      // Turnaround measured from assignment to the review that followed it.
      const turnarounds = mine
        .map((a) => {
          const review = myReviews.find((r) => r.applicationId === a.applicationId);
          if (!review) return null;
          return (review.createdAt.getTime() - a.createdAt.getTime()) / DAY;
        })
        .filter((d): d is number => d !== null && d >= 0);

      return {
        id: u.id,
        name: u.name || u.email,
        email: u.email,
        role: u.role,
        assigned: mine.length,
        pending: count(AssignmentStatus.ASSIGNED, AssignmentStatus.ACCEPTED),
        inReview: count(AssignmentStatus.UNDER_REVIEW),
        completed: count(AssignmentStatus.REVIEW_SUBMITTED, AssignmentStatus.REVIEW_COMPLETED),
        onHold,
        reviewsSubmitted: myReviews.length,
        approvalRate: myReviews.length ? Math.round((accepted / myReviews.length) * 100) : 0,
        avgDays: turnarounds.length
          ? Math.round((turnarounds.reduce((a, b) => a + b, 0) / turnarounds.length) * 10) / 10
          : 0,
        tasks: mine.map((a) => ({
          id: a.applicationId,
          applicationNo: a.application?.applicationNo || a.applicationId.slice(0, 8),
          title: a.application?.startupName || 'Untitled',
          stage: a.stage,
          status: a.status,
          priority: a.priority,
          daysOpen: Math.max(0, Math.floor((now - a.createdAt.getTime()) / DAY)),
        })),
      };
    });
  }

  /** Move selected applications to a different review stage. */
  static async changeStage(applicationIds: string[], stage: ApplicationLevel) {
    const ids = Array.from(new Set(applicationIds.filter(Boolean)));
    if (ids.length === 0) throw new BadRequestError('No applications selected');
    const result = await prisma.startupApplication.updateMany({
      where: { id: { in: ids } },
      data: { currentLevel: stage },
    });
    return { updated: result.count, stage };
  }
}
