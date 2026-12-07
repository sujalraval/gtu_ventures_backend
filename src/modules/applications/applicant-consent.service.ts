/**
 * The consent an applicant gives on the public application form.
 *
 * Form A has carried a declaration for as long as it has existed - "the
 * information is true and correct to the best of my knowledge" - and that is
 * not consent. A declaration is a statement the applicant makes about their
 * own answers; consent is permission to do something with them. They are kept
 * apart here, because an institution that collected only the first cannot show
 * what anybody agreed to.
 *
 * Three decisions carried over from GUSEC's implementation:
 *
 * **Consent is recorded per purpose, with the wording and version actually
 * shown.** Consent is to what was said, so a record pointing at "the current
 * notice" proves nothing once the notice has been revised. That is why
 * `ConsentRecord` carries `noticeText` as well as `noticeVersion`.
 *
 * **A declined optional purpose is recorded as declined, not left out.**
 * "They said no" and "we never asked" are different facts, and only one of
 * them is a defence.
 *
 * **The mandatory purpose is enforced here, not in the browser.** A submit
 * button the form disables is a courtesy; the check that refuses the write is
 * the control.
 *
 * One difference from GUSEC: there, the notice wording is an Admin Masters
 * entry so a centre can revise it without a release. GTU Ventures has not
 * ported Admin Masters, so the wording below is the notice. Revising it is a
 * code change for now - noted rather than worked around, because inventing a
 * second settings store for one piece of text would be worse.
 */
import prisma from '../../lib/prisma';
import { BadRequestError } from '../../common/utils/apiError';
import { recordConsent } from '../governance/consent.service';

/**
 * A founder is the subject type consent is recorded against, so an applicant's
 * consent and an onboarded founder's consent sit in one register.
 */
export const SUBJECT_TYPE = 'FOUNDER';

export interface ConsentPurpose {
  code: string;
  label: string;
  /** The sentence shown beside the box, as the applicant read it. */
  text: string;
  required: boolean;
}

export interface ConsentNotice {
  version: string;
  /** The notice as one piece of text, for a record and for an export. */
  preamble: string;
  /**
   * The same notice split into paragraphs.
   *
   * Split here rather than in the screen, so there is one notice with one
   * layout rather than every surface that shows it deciding where the
   * paragraphs fall.
   */
  paragraphs: string[];
  purposes: ConsentPurpose[];
}

/**
 * The version label shipped with this build.
 *
 * Change it whenever the wording below changes: a consent record's version is
 * how anybody later tells which wording was shown.
 */
const VERSION = 'FORM-A/2026.1';

/**
 * `{centre}` and `{contact}` are filled from the Incubation Center profile
 * where one is set, so the notice names the institution rather than saying
 * "the centre" to somebody who has never heard it called that.
 */
const PREAMBLE = [
  '{centre} collects the information in this form, and the documents attached to it, in order to assess your application for incubation support.',
  'Your application is read by the centre\u2019s staff, by the external experts and committee members who evaluate it, and by the officers who administer any support awarded. Where a programme is funded by a government department or an agency, the centre reports on it to that funder. It is kept for as long as the centre\u2019s retention schedule requires, which is available on request.',
  'You may ask what personal information the centre holds about you, ask for it to be corrected, or withdraw a consent you give below, by writing to {contact}. The centre will respond within 30 days. Withdrawing the first consent means your application cannot be assessed any further.',
].join('\n\n');

/**
 * The three purposes, separated on purpose.
 *
 * The first is what processing the application requires, and the application
 * cannot proceed without it. The other two are not required for it, so they
 * are asked separately and the application is assessed identically either way
 * - bundling them into one mandatory tick is exactly what the "free and
 * specific" standard rules out, and it is also what makes a consent register
 * worthless, because everybody appears to have agreed to everything.
 */
const PURPOSES: ConsentPurpose[] = [
  {
    code: 'application_processing',
    label: 'Assessing this application',
    required: true,
    text:
      'I consent to {centre} collecting and processing the personal information and documents in this application in order to assess it, verify what it states, place it before the review and selection committees, administer any support awarded, and meet the centre\u2019s statutory and funding-agency reporting obligations. I understand that I may withdraw this consent at any time, and that if I do, my application cannot be assessed any further.',
  },
  {
    code: 'opportunity_sharing',
    label: 'Introductions to mentors, investors and partner programmes',
    required: false,
    text:
      'I consent to a summary of my application and my contact details being shared with mentors, investors, partner agencies and government programmes where {centre} considers there is an opportunity relevant to my startup. This is optional, and my application is assessed in exactly the same way whether or not I agree.',
  },
  {
    code: 'programme_updates',
    label: 'News about other programmes and events',
    required: false,
    text:
      'I consent to {centre} sending me information about its other programmes, events and funding opportunities. This is optional, and I may unsubscribe at any time.',
  },
];

/** A blank line is what separates two paragraphs of the notice. */
const PARAGRAPH_BREAK = /\n\s*\n/;

/** The centre's name and contact address, for the tokens in the wording. */
async function centre(): Promise<{ name: string; contact: string }> {
  const row = await prisma.incubationCenter
    .findFirst({ select: { name: true, email: true }, orderBy: { createdAt: 'asc' } })
    .catch(() => null);
  return {
    name: row?.name?.trim() || 'GTU Ventures',
    contact: row?.email?.trim() || 'the centre\u2019s grievance officer',
  };
}

const fill = (text: string, c: { name: string; contact: string }) =>
  text.replace(/\{centre\}/g, c.name).replace(/\{contact\}/g, c.contact);

/** The notice as it should be shown right now. */
export async function notice(): Promise<ConsentNotice> {
  const c = await centre();
  const preamble = fill(PREAMBLE, c);
  return {
    version: VERSION,
    preamble,
    paragraphs: preamble
      .split(PARAGRAPH_BREAK)
      .map((para) => para.trim())
      .filter(Boolean),
    purposes: PURPOSES.map((p) => ({ ...p, text: fill(p.text, c) })),
  };
}

/**
 * Refuse the submission unless every required consent was given.
 *
 * Separate from recording it, and called before the application is written, so
 * the two happen in the right order: a submission that is going to be refused
 * must not leave consent rows behind, and a consent row must not exist for an
 * application that was never stored.
 *
 * Returns the notice it checked against, so the caller records against the
 * same wording it validated.
 */
export async function assertAccepted(accepted: string[] | undefined): Promise<ConsentNotice> {
  const current = await notice();
  const given = new Set((accepted ?? []).map((c) => String(c).trim()).filter(Boolean));

  const missing = current.purposes.filter((p) => p.required && !given.has(p.code));
  if (missing.length) {
    throw new BadRequestError(
      `This application cannot be submitted without the consent for ${missing
        .map((p) => p.label.toLowerCase())
        .join(', ')}.`,
    );
  }
  return current;
}

/**
 * Write one record per purpose, granted or declined, against the wording and
 * version that were shown.
 */
export async function recordAccepted(
  current: ConsentNotice,
  input: {
    subjectId: string;
    accepted: string[] | undefined;
    channel?: string | null;
    ip?: string | null;
  },
): Promise<{ version: string; granted: string[]; declined: string[] }> {
  const given = new Set((input.accepted ?? []).map((c) => String(c).trim()).filter(Boolean));
  const granted: string[] = [];
  const declined: string[] = [];

  for (const p of current.purposes) {
    const yes = given.has(p.code);
    await recordConsent({
      subjectType: SUBJECT_TYPE,
      subjectId: input.subjectId,
      purpose: p.code,
      noticeText: p.text,
      noticeVersion: current.version,
      channel: input.channel ?? 'FORM_A',
      ip: input.ip ?? null,
      granted: yes,
    });
    (yes ? granted : declined).push(p.code);
  }

  return { version: current.version, granted, declined };
}
