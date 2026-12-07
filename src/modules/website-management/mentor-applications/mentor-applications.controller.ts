import { Request, Response } from 'express';
import * as service from './mentor-applications.service';
import { MentorApplicationError } from './mentor-applications.service';

/** The signed-in reviewer, when there is one. */
const reviewerId = (req: Request): number | undefined => {
  const id = (req as any).user?.id;
  const n = Number(id);
  return Number.isFinite(n) ? n : undefined;
};

const fail = (res: Response, error: any) => {
  if (error instanceof MentorApplicationError) {
    return res.status(error.status).json({ success: false, error: error.message });
  }
  // eslint-disable-next-line no-console
  console.error('[mentor-applications]', error);
  return res.status(500).json({ success: false, error: 'Something went wrong.' });
};

export class MentorApplicationsController {
  /** Public. The mentor onboarding form posts here. */
  static async submit(req: Request, res: Response) {
    try {
      const photo = (req as any).file
        ? `/uploads/mentors/${(req as any).file.filename}`
        : undefined;
      const data = await service.submit(req.body ?? {}, photo);
      res.status(201).json({
        success: true,
        data,
        message:
          'Thank you. Your application has been received and will be reviewed by our team.',
      });
    } catch (error) {
      fail(res, error);
    }
  }

  static async list(req: Request, res: Response) {
    try {
      const result = await service.list({
        status: req.query.status as string,
        q: req.query.q as string,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
      });
      res.json({ success: true, ...result });
    } catch (error) {
      fail(res, error);
    }
  }

  static async counts(_req: Request, res: Response) {
    try {
      res.json({ success: true, data: await service.counts() });
    } catch (error) {
      fail(res, error);
    }
  }

  static async get(req: Request, res: Response) {
    try {
      res.json({ success: true, data: await service.get(Number(req.params.id)) });
    } catch (error) {
      fail(res, error);
    }
  }

  static async approve(req: Request, res: Response) {
    try {
      const result = await service.approve(
        Number(req.params.id),
        reviewerId(req),
        req.body?.note,
      );
      res.json({
        success: true,
        data: result,
        message: `${result.mentor.name} has been published to the website.`,
      });
    } catch (error) {
      fail(res, error);
    }
  }

  static async reject(req: Request, res: Response) {
    try {
      const data = await service.reject(
        Number(req.params.id),
        reviewerId(req),
        req.body?.note,
      );
      res.json({ success: true, data });
    } catch (error) {
      fail(res, error);
    }
  }

  static async reopen(req: Request, res: Response) {
    try {
      res.json({ success: true, data: await service.reopen(Number(req.params.id)) });
    } catch (error) {
      fail(res, error);
    }
  }
}
