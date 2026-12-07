import { Request, Response } from 'express';
import asyncHandler from '../../common/utils/asyncHandler';
import * as ReportService from './report.service';

export class ReportController {
  static get = asyncHandler(async (req: Request, res: Response) => {
    const data = await ReportService.getReport(req.params['eventId'] as string);
    res.json({ success: true, data });
  });

  static save = asyncHandler(async (req: Request, res: Response) => {
    const { summary, published } = req.body ?? {};
    const data = await ReportService.saveReport(req.params['eventId'] as string, {
      summary,
      // The form posts multipart/JSON indifferently, so accept the string too.
      published: published === undefined ? undefined : published === true || published === 'true',
    });
    res.json({ success: true, data });
  });

  static addPhotos = asyncHandler(async (req: Request, res: Response) => {
    const files = (req.files as Express.Multer.File[]) ?? [];
    const data = await ReportService.addPhotos(req.params['eventId'] as string, files);
    res.status(201).json({ success: true, data });
  });

  static updatePhoto = asyncHandler(async (req: Request, res: Response) => {
    const { caption, position } = req.body ?? {};
    const data = await ReportService.updatePhoto(
      req.params['eventId'] as string,
      req.params['photoId'] as string,
      { caption, position },
    );
    res.json({ success: true, data });
  });

  static deletePhoto = asyncHandler(async (req: Request, res: Response) => {
    const data = await ReportService.deletePhoto(
      req.params['eventId'] as string,
      req.params['photoId'] as string,
    );
    res.json({ success: true, data });
  });
}
