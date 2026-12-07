/**
 * Mentor self-onboarding.
 *
 * A mentor submits through the public site, an administrator reviews, and
 * approval publishes them into the website's mentor directory (`WebMentor`).
 *
 * The submission is kept in its own table rather than as a DRAFT `WebMentor`
 * row. An unreviewed submission is untrusted public input; the directory is
 * published content. Keeping them apart means a listing query that forgets to
 * filter on `publishState` still cannot leak an unapproved mentor, and a
 * rejection leaves a record rather than a hole.
 */
import prisma from '../../../lib/prisma';

/** Fields the applicant controls. Anything outside this list is ignored. */
const APPLICANT_FIELDS = [
  'name', 'email', 'phone', 'designation', 'org', 'industry', 'years',
  'bio', 'engagement', 'mode', 'sectors', 'languages', 'linkedin', 'website',
] as const;

/** Applicant fields stored as JSON arrays. */
const ARRAY_FIELDS = ['expertise', 'support', 'mtype'] as const;

/** Caps on free text, so a submission cannot be used to fill the database. */
const MAX_LEN: Record<string, number> = { bio: 4000, name: 200, email: 200 };
const DEFAULT_MAX_LEN = 500;

export class MentorApplicationError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const trimmed = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  return s.length ? s : undefined;
};

/**
 * Coerce a submitted list into a string array.
 *
 * Accepts a real array, or a comma-separated string, because the public form
 * posts multi-selects one way and free-text "areas of expertise" the other.
 */
const toArray = (v: unknown): string[] | undefined => {
  let parts: unknown[];
  if (Array.isArray(v)) parts = v;
  else if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return undefined;
    // A JSON array arrives as a string through multipart/form-data.
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        parts = Array.isArray(parsed) ? parsed : [s];
      } catch {
        parts = s.split(',');
      }
    } else parts = s.split(',');
  } else return undefined;

  const out = parts
    .map((p) => (typeof p === 'string' ? p.trim() : String(p ?? '').trim()))
    .filter(Boolean)
    .slice(0, 50);
  return out.length ? out : undefined;
};

/**
 * Build the stored row from a request body.
 *
 * Whitelisted rather than spread: `status`, `reviewNote` and
 * `publishedMentorId` decide whether a mentor appears on the website, and a
 * submission that could set them would be a self-approval.
 */
const sanitise = (body: Record<string, any>) => {
  const data: Record<string, any> = {};

  for (const key of APPLICANT_FIELDS) {
    const value = trimmed(body[key]);
    if (value === undefined) continue;
    data[key] = value.slice(0, MAX_LEN[key] ?? DEFAULT_MAX_LEN);
  }
  for (const key of ARRAY_FIELDS) {
    const value = toArray(body[key]);
    if (value !== undefined) data[key] = value;
  }

  if (!data.name) throw new MentorApplicationError('Your name is required.');
  if (!data.email) throw new MentorApplicationError('An email address is required.');
  // Deliberately permissive: enough to catch a typo, not a validator that
  // rejects legitimate addresses. The address is confirmed by the admin
  // reaching out, not by this check.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
    throw new MentorApplicationError('That email address does not look right.');
  }

  return data;
};

/** Record a public submission. */
export async function submit(body: Record<string, any>, photo?: string) {
  const data = sanitise(body);
  if (photo) data.photo = photo;

  const created = await prisma.mentorApplication.create({ data: data as any });
  // Only what the applicant needs to know they succeeded. The row itself is
  // admin-only; echoing it back would disclose the review fields.
  return { id: created.id, name: created.name, submittedAt: created.createdAt };
}

export interface ListOptions {
  status?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

/** The admin review queue. */
export async function list(opts: ListOptions = {}) {
  const page = Math.max(1, Number(opts.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(opts.pageSize) || 20));

  const where: Record<string, any> = {};
  if (opts.status && opts.status !== 'ALL') where.status = opts.status;
  if (opts.q?.trim()) {
    const q = opts.q.trim();
    where.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { email: { contains: q, mode: 'insensitive' } },
      { org: { contains: q, mode: 'insensitive' } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.mentorApplication.findMany({
      where,
      // Pending first so the queue opens on what needs a decision, then newest
      // first within each group. PENDING sorts before APPROVED and REJECTED by
      // the enum's declaration order.
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.mentorApplication.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}

/** Counts per status, for the queue's filter tabs and the nav badge. */
export async function counts() {
  const grouped = await prisma.mentorApplication.groupBy({
    by: ['status'],
    _count: { _all: true },
  });
  const out = { PENDING: 0, APPROVED: 0, REJECTED: 0, ALL: 0 };
  for (const g of grouped) {
    out[g.status as keyof typeof out] = g._count._all;
    out.ALL += g._count._all;
  }
  return out;
}

export async function get(id: number) {
  const row = await prisma.mentorApplication.findUnique({ where: { id } });
  if (!row) throw new MentorApplicationError('Application not found.', 404);
  return row;
}

/**
 * Approve an application and publish the mentor.
 *
 * The copy into `WebMentor` and the status change are one transaction: a
 * failure partway through would otherwise leave an application marked approved
 * with nothing on the website, or a published mentor whose application still
 * shows as pending in the queue.
 *
 * `initials` is derived here because `WebMentor` renders them when no photo was
 * supplied, and the public form does not ask for them.
 */
export async function approve(id: number, reviewerId?: number, note?: string) {
  const app = await get(id);

  if (app.publishedMentorId) {
    throw new MentorApplicationError(
      'This application has already been published. Edit the mentor in the directory instead.',
      409,
    );
  }

  const initials = app.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return prisma.$transaction(async (tx) => {
    const mentor = await tx.webMentor.create({
      data: {
        name: app.name,
        initials: initials || null,
        photo: app.photo,
        designation: app.designation,
        org: app.org,
        industry: app.industry,
        years: app.years,
        mtype: app.mtype ?? undefined,
        bio: app.bio,
        expertise: app.expertise ?? undefined,
        support: app.support ?? undefined,
        engagement: app.engagement,
        mode: app.mode,
        sectors: app.sectors,
        languages: app.languages,
        linkedin: app.linkedin,
        website: app.website,
        email: app.email,
        publishState: 'PUBLISHED',
      } as any,
    });

    const updated = await tx.mentorApplication.update({
      where: { id },
      data: {
        status: 'APPROVED',
        reviewNote: note?.trim() || null,
        reviewedAt: new Date(),
        reviewedBy: reviewerId ?? null,
        publishedMentorId: mentor.id,
      },
    });

    return { application: updated, mentor };
  });
}

/**
 * Reject an application.
 *
 * A reason is required. It is stored for the record and so that whoever
 * replies to the applicant has something to go on — nothing is sent
 * automatically.
 */
export async function reject(id: number, reviewerId?: number, note?: string) {
  await get(id);
  const reason = note?.trim();
  if (!reason) throw new MentorApplicationError('A reason for rejection is required.');

  return prisma.mentorApplication.update({
    where: { id },
    data: {
      status: 'REJECTED',
      reviewNote: reason.slice(0, 2000),
      reviewedAt: new Date(),
      reviewedBy: reviewerId ?? null,
    },
  });
}

/**
 * Return an application to the queue.
 *
 * Only for one not yet published: once a `WebMentor` row exists the directory
 * is the source of truth, and reopening would invite two records of the same
 * mentor drifting apart.
 */
export async function reopen(id: number) {
  const app = await get(id);
  if (app.publishedMentorId) {
    throw new MentorApplicationError(
      'This mentor is already published. Unpublish or edit them in the directory instead.',
      409,
    );
  }
  return prisma.mentorApplication.update({
    where: { id },
    data: { status: 'PENDING', reviewNote: null, reviewedAt: null, reviewedBy: null },
  });
}
