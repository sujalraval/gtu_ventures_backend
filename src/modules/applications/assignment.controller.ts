import { Request, Response } from 'express';
import { ApplicationLevel, AssignmentStatus } from '@prisma/client';
import asyncHandler from '../../common/utils/asyncHandler';
import { AssignmentService } from './assignment.service';

export class AssignmentController {
  static bulkAssign = asyncHandler(async (req: Request, res: Response) => {
    const actorId = (req as any).user.id;
    const result = await AssignmentService.bulkAssign(req.body, actorId);

    const parts: string[] = [];
    if (result.assigned) parts.push(`${result.assigned} assigned`);
    if (result.reassigned) parts.push(`${result.reassigned} reassigned`);
    if (result.skipped) parts.push(`${result.skipped} skipped`);

    res.json({
      success: true,
      message: parts.length
        ? `${parts.join(', ')} - ${result.reviewerName}`
        : 'Nothing to assign',
      data: result,
    });
  });

  static stats = asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await AssignmentService.stats() });
  });

  static reviewerSummary = asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await AssignmentService.reviewerSummary() });
  });

  static history = asyncHandler(async (req: Request, res: Response) => {
    const applicationId = req.query.applicationId as string | undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    res.json({ success: true, data: await AssignmentService.history(applicationId, limit) });
  });

  /**
   * Reviewer-driven transitions. Restricted to the two states a reviewer
   * actually causes; everything past REVIEW_SUBMITTED is set by the system
   * when a review is submitted, not claimed by the reviewer.
   */
  static setMyStatus = asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user.id;
    const id = String(req.params.id);
    const { status } = req.body as { status?: string };

    const allowed: AssignmentStatus[] = [AssignmentStatus.ACCEPTED, AssignmentStatus.UNDER_REVIEW];
    if (!status || !allowed.includes(status as AssignmentStatus)) {
      return res.status(400).json({ success: false, message: 'Unsupported assignment status' });
    }

    const updated = await AssignmentService.markStatusForReviewer(
      id,
      userId,
      status as AssignmentStatus,
    );
    res.json({ success: true, data: { updated } });
  });

  static staffWorkload = asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: await AssignmentService.staffWorkload() });
  });

  static changeStage = asyncHandler(async (req: Request, res: Response) => {
    const { applicationIds, stage } = req.body;
    const result = await AssignmentService.changeStage(
      applicationIds,
      stage as ApplicationLevel,
    );
    res.json({
      success: true,
      message: `${result.updated} application(s) moved to ${result.stage}`,
      data: result,
    });
  });
}
