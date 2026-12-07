import { Request, Response } from 'express';
import asyncHandler from '../../common/utils/asyncHandler';
import { StaffReviewService } from './staffReview.service';
import { AssessmentService } from './assessment.service';

/**
 * The staff member's own review workload.
 *
 * Every endpoint here is scoped to the caller: a reviewer sees their queue, not
 * a queue. The reviewer id is taken from the token rather than the query string,
 * so one staff member cannot read another's workload by changing a parameter.
 */
export class StaffReviewController {
  static dashboard = asyncHandler(async (req: Request, res: Response) => {
    const reviewerId = (req as any).user?.id;
    const data = await StaffReviewService.dashboard(reviewerId, req.query as any);
    res.json({ success: true, data });
  });

  static queue = asyncHandler(async (req: Request, res: Response) => {
    const reviewerId = (req as any).user?.id;
    const data = await StaffReviewService.queue(reviewerId, req.query as any);
    res.json({ success: true, data });
  });

  /** The programmes and sectors this reviewer has work in, for the filters. */
  static filterOptions = asyncHandler(async (req: Request, res: Response) => {
    const reviewerId = (req as any).user?.id;
    const data = await StaffReviewService.filterOptions(reviewerId);
    res.json({ success: true, data });
  });

  static report = asyncHandler(async (req: Request, res: Response) => {
    const reviewerId = (req as any).user?.id;
    const data = await StaffReviewService.report(reviewerId, req.query as any);
    res.json({ success: true, data });
  });

  /** The assessment criteria and the status vocabulary, in one definition. */
  static criteria = asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await StaffReviewService.criteria() });
  });

  /** How a score becomes a result. Readable by staff so the form can explain itself. */
  static getAssessmentConfig = asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await AssessmentService.getConfig() });
  });

  /** Changing the rule is an administrator's decision, not a reviewer's. */
  static setAssessmentConfig = asyncHandler(async (req: Request, res: Response) => {
    const actorId = (req as any).user?.id;
    const data = await AssessmentService.setConfig(req.body ?? {}, actorId);
    res.json({ success: true, data });
  });
}

export default StaffReviewController;
