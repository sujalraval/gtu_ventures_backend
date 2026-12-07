// @ts-nocheck
import { Request, Response } from 'express';
import prisma from '../../../lib/prisma';

class MentorsController {
  /**
   * The public mentor directory.
   *
   * Published rows only. This endpoint is unauthenticated and is what the
   * website renders, so it must not serve a mentor who is still a draft, is
   * under review, or has been archived - mentor onboarding turns on exactly
   * that distinction, and before this filter existed every row was served
   * whatever its publishState said.
   */
  async getAll(req: Request, res: Response) {
    try {
      const mentors = await prisma.webMentor.findMany({
        where: { publishState: 'PUBLISHED' },
        orderBy: { id: 'desc' }
      });
      res.json(mentors);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }

  /** Every mentor whatever its state, for the CMS list. Admin only. */
  async getAllAdmin(req: Request, res: Response) {
    try {
      const mentors = await prisma.webMentor.findMany({
        orderBy: { id: 'desc' }
      });
      res.json(mentors);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }

  async getOne(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const mentor = await prisma.webMentor.findUnique({ where: { id: parseInt(id) } });
      if (!mentor) return res.status(404).json({ error: 'Mentor not found' });
      res.json(mentor);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }

  async create(req: Request, res: Response) {
    try {
      const data = { ...req.body };
      const mentor = await prisma.webMentor.create({ data });
      res.status(201).json(mentor);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  }

  async update(req: Request, res: Response) {
    try {
      const { id } = req.params;
      (req as any).auditBefore = await prisma.webMentor.findUnique({ where: { id: parseInt(id) } });
      
      const mentor = await prisma.webMentor.update({
        where: { id: parseInt(id) },
        data: req.body
      });
      res.json(mentor);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  }

  async delete(req: Request, res: Response) {
    try {
      const { id } = req.params;
      await prisma.webMentor.delete({ where: { id: parseInt(id) } });
      res.json({ message: 'Mentor deleted successfully' });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }
}

export default new MentorsController();
