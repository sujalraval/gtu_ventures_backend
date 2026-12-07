/**
 * Recording a consent.
 *
 * This is the one piece of GUSEC's governance module that the public
 * application form needs. The rest of that module - the registers, the
 * retention schedule, the compliance screens - is not ported, so rather than
 * bring in a module to use a single function, the function lives here on its
 * own and the module can grow around it later if it is ever wanted.
 */
import prisma from '../../lib/prisma';
import { BadRequestError, NotFoundError } from '../../common/utils/apiError';

export const SUBJECT_TYPES = ['EMPLOYEE', 'FOUNDER', 'PARTICIPANT', 'MENTOR', 'OTHER'] as const;

/**
 * Record consent, with the exact wording that was shown.
 *
 * The notice text is kept because consent is to what was said: a record that
 * points at "the privacy notice" cannot show what the notice said on the day,
 * and the notice will have changed.
 */
export async function recordConsent(input: {
  subjectType: string;
  subjectId: string;
  purpose: string;
  noticeText?: string | null;
  noticeVersion?: string | null;
  channel?: string | null;
  ip?: string | null;
  /**
   * False records a refusal rather than a grant.
   *
   * An optional purpose that was declined has to be stored, not omitted:
   * "they said no" and "we never asked" are different facts, and only one of
   * them is a defence. Defaults to true, so a caller recording a grant need
   * not say so.
   */
  granted?: boolean;
}) {
  const subjectType = String(input.subjectType ?? '').toUpperCase();
  if (!(SUBJECT_TYPES as readonly string[]).includes(subjectType)) {
    throw new BadRequestError(`A subject is one of ${SUBJECT_TYPES.join(', ')}`);
  }
  if (!input.subjectId?.trim()) throw new BadRequestError('Consent needs a subject');
  if (!input.purpose?.trim()) {
    throw new BadRequestError('Consent needs the purpose it was given for');
  }
  if (!input.noticeText?.trim() && !input.noticeVersion?.trim()) {
    throw new BadRequestError(
      'Record either the notice text shown or its version, so what was consented to is knowable',
    );
  }

  return prisma.consentRecord.create({
    data: {
      subjectType,
      subjectId: input.subjectId.trim(),
      purpose: input.purpose.trim(),
      noticeText: input.noticeText?.trim() || null,
      noticeVersion: input.noticeVersion?.trim() || null,
      channel: input.channel?.trim() || null,
      ip: input.ip ?? null,
      granted: input.granted !== false,
    },
  });
}

/** Withdrawal is a new state on the record, not a deletion of it. */
export async function withdrawConsent(id: string) {
  const row = await prisma.consentRecord.findUnique({ where: { id } });
  if (!row) throw new NotFoundError('Consent record not found');
  if (row.withdrawnAt) throw new BadRequestError('That consent is already withdrawn');
  return prisma.consentRecord.update({
    where: { id },
    data: { granted: false, withdrawnAt: new Date() },
  });
}
