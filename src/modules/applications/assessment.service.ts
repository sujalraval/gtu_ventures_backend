import prisma from '../../lib/prisma';
import { BadRequestError } from '../../common/utils/apiError';
import { scoreReview, type ScoredReview } from './assessmentCriteria';

/**
 * Turning a scored review into an assessment result.
 *
 * The requirement was explicitly "flexible, and can be overridden later", and the
 * business rule for accept-versus-reject was undecided. So nothing is decided
 * here in code: the reviewer records the outcome, and an optional configured pass
 * mark can *propose* one. With no configuration row — which is the state on every
 * existing installation — this behaves exactly as reviews behaved before it
 * existed, so switching the feature on changes nothing until someone chooses a
 * rule.
 *
 * Three levers, all stored rather than compiled in:
 *   passMarkPercent   null disables the score rule entirely
 *   autoApply         false means the rule only suggests; true means it decides
 *   blockOnIncomplete false records a short review as INCOMPLETE; true refuses it
 */

export type AssessmentResult = 'ACCEPTED' | 'REJECTED' | 'INCOMPLETE' | 'HOLD';
export type ResultSource = 'REVIEWER' | 'RULE' | 'RULE_OVERRIDDEN';

const RESULTS = new Set<string>(['ACCEPTED', 'REJECTED', 'INCOMPLETE', 'HOLD']);

export interface EffectiveConfig {
  passMarkPercent: number | null;
  autoApply: boolean;
  allowOverride: boolean;
  blockOnIncomplete: boolean;
  /** True when no row exists, so callers can say "not configured" rather than guess. */
  isDefault: boolean;
}

/** The permissive default: no rule, reviewer decides, nothing blocked. */
const DEFAULTS: EffectiveConfig = {
  passMarkPercent: null,
  autoApply: false,
  allowOverride: true,
  blockOnIncomplete: false,
  isDefault: true,
};

export class AssessmentService {
  static async getConfig(): Promise<EffectiveConfig> {
    const row = await prisma.reviewAssessmentConfig.findFirst({
      where: { isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
    if (!row) return { ...DEFAULTS };

    return {
      passMarkPercent: row.passMarkPercent ?? null,
      autoApply: row.autoApply,
      allowOverride: row.allowOverride,
      blockOnIncomplete: row.blockOnIncomplete,
      isDefault: false,
    };
  }

  /**
   * Replace the configuration.
   *
   * One active row: a second would make "the rule" ambiguous, and which one won
   * would depend on an ordering nobody can see. Earlier rows are deactivated
   * rather than deleted so a change of policy stays visible.
   */
  static async setConfig(
    input: {
      passMarkPercent?: number | null;
      autoApply?: boolean;
      allowOverride?: boolean;
      blockOnIncomplete?: boolean;
    },
    actorId: string,
  ) {
    const pass = input.passMarkPercent;
    if (pass !== undefined && pass !== null && (pass < 0 || pass > 100)) {
      throw new BadRequestError('The pass mark must be a percentage between 0 and 100.');
    }
    if (input.autoApply && (pass === null || pass === undefined)) {
      // Checked against what this call will produce, not against what is stored
      // now: setConfig replaces the row wholesale, so omitting the pass mark
      // clears it. Consulting the current row here let "autoApply on, no
      // threshold" through whenever the previous row happened to have one —
      // an incoherent state where the rule is on and can never fire.
      throw new BadRequestError(
        'Set a pass mark in the same call as turning on automatic results. ' +
          'Automatic results with no threshold is a rule that can never decide ' +
          'anything, so every review would come back unassessed.',
      );
    }

    return prisma.$transaction(async (tx) => {
      await tx.reviewAssessmentConfig.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      });
      return tx.reviewAssessmentConfig.create({
        data: {
          passMarkPercent: pass ?? null,
          autoApply: input.autoApply ?? false,
          allowOverride: input.allowOverride ?? true,
          blockOnIncomplete: input.blockOnIncomplete ?? false,
          isActive: true,
          updatedBy: actorId,
        },
      });
    });
  }

  /**
   * What the configured rule would make of this score. Null when no rule is set.
   */
  static suggest(scored: ScoredReview, config: EffectiveConfig): AssessmentResult | null {
    if (scored.missing.length > 0) return 'INCOMPLETE';
    if (config.passMarkPercent === null) return null;
    return scored.percent >= config.passMarkPercent ? 'ACCEPTED' : 'REJECTED';
  }

  /**
   * Decide what to record, given the score, the reviewer's choice and the config.
   *
   * Reads as a precedence list rather than a flowchart on purpose:
   *   1. A mandatory criterion missing, with blocking on  -> refuse the submission
   *   2. The reviewer named a result, and override allowed -> theirs
   *   3. autoApply with a rule                             -> the rule's
   *   4. Otherwise                                         -> the reviewer's, or
   *      nothing at all, which leaves the review honestly unassessed
   */
  static async resolve(
    input: Record<string, any>,
    opts: { requested?: string | null; overrideReason?: string | null } = {},
  ): Promise<{
    scored: ScoredReview;
    result: AssessmentResult | null;
    source: ResultSource | null;
    suggested: AssessmentResult | null;
    overrideReason: string | null;
  }> {
    const scored = scoreReview(input);
    const config = await this.getConfig();
    const suggested = this.suggest(scored, config);

    if (scored.missing.length > 0 && config.blockOnIncomplete) {
      throw new BadRequestError(
        `Score every mandatory criterion before submitting. Missing: ${scored.missing.join(', ')}.`,
      );
    }

    const requested = opts.requested?.trim().toUpperCase() || null;
    if (requested && !RESULTS.has(requested)) {
      throw new BadRequestError(
        `Unknown assessment result "${requested}". Use one of ${[...RESULTS].join(', ')}.`,
      );
    }

    // A short review is INCOMPLETE whatever anyone asked for: calling it
    // Accepted while a mandatory criterion is unscored is the one combination
    // that would make the status meaningless.
    if (scored.missing.length > 0) {
      return {
        scored,
        result: 'INCOMPLETE',
        source: requested ? 'REVIEWER' : 'RULE',
        suggested,
        overrideReason: opts.overrideReason?.trim() || null,
      };
    }

    if (requested) {
      const disagrees = suggested !== null && suggested !== requested;
      if (disagrees && !config.allowOverride) {
        throw new BadRequestError(
          `The configured rule makes this ${suggested} at ${scored.percent}%, and ` +
            `overriding it is turned off. Change the result to ${suggested}, or ` +
            `allow overrides in the review assessment settings.`,
        );
      }
      if (disagrees && !opts.overrideReason?.trim()) {
        throw new BadRequestError(
          `The configured rule makes this ${suggested} at ${scored.percent}%. ` +
            `Give a reason for recording ${requested} instead.`,
        );
      }
      return {
        scored,
        result: requested as AssessmentResult,
        source: disagrees ? 'RULE_OVERRIDDEN' : 'REVIEWER',
        suggested,
        overrideReason: disagrees ? opts.overrideReason!.trim() : null,
      };
    }

    if (config.autoApply && suggested) {
      return { scored, result: suggested, source: 'RULE', suggested, overrideReason: null };
    }

    // Nothing recorded. Honest: the review exists, its outcome has not been
    // stated, and the queue shows it as Completed rather than inventing one.
    return { scored, result: null, source: null, suggested, overrideReason: null };
  }
}

export default AssessmentService;
