import { z } from 'zod';

const STAGES = ['SCREENING', 'LEVEL_1', 'LEVEL_2', 'LEVEL_3', 'CEO'] as const;

export const BulkAssignSchema = z.object({
  // No upper bound on purpose: the admin decides the batch size, so 25, 50 or
  // 200 applications in one call are all valid.
  applicationIds: z.array(z.string().uuid('Invalid application id')).min(1, 'Select at least one application'),
  reviewerId: z.string().uuid('Invalid reviewer id'),
  stage: z.enum(STAGES).optional(),
  dueDate: z.string().nullable().optional(),
  priority: z.enum(['NORMAL', 'HIGH', 'URGENT']).optional(),
  remarks: z.string().max(2000).nullable().optional(),
  overwriteExisting: z.boolean().optional(),
});

export const bulkAssignRouteSchema = z.object({ body: BulkAssignSchema });

export const ChangeStageSchema = z.object({
  applicationIds: z.array(z.string().uuid('Invalid application id')).min(1, 'Select at least one application'),
  stage: z.enum(STAGES),
});

export const changeStageRouteSchema = z.object({ body: ChangeStageSchema });

export type BulkAssignBody = z.infer<typeof BulkAssignSchema>;
