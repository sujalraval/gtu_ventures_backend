// @ts-nocheck
import { Request, Response } from 'express';
import prisma from '../../../lib/prisma';

/** Coerce the form's string inputs into the column types Prisma expects. */
function normalise(body: any) {
  const data: any = {};
  if (body.label !== undefined) data.label = String(body.label).trim();
  if (body.value !== undefined) data.value = parseInt(body.value, 10);
  // Empty string means "no affix", which is NULL rather than "".
  if (body.prefix !== undefined) data.prefix = body.prefix === '' ? null : body.prefix;
  if (body.suffix !== undefined) data.suffix = body.suffix === '' ? null : body.suffix;
  if (body.position !== undefined) data.position = parseInt(body.position, 10) || 0;
  if (body.publishState !== undefined) data.publishState = body.publishState;
  return data;
}

class ImpactStatsController {
  /**
   * The public contract the website reads. Published rows only, in display
   * order — a draft figure must never reach the home page.
   */
  async getPublished(req: Request, res: Response) {
    try {
      const items = await prisma.webImpactStat.findMany({
        where: { publishState: 'PUBLISHED' },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      });
      res.json(items);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }

  /** Everything, drafts included, for the CMS list screen. */
  async getAll(req: Request, res: Response) {
    try {
      const items = await prisma.webImpactStat.findMany({
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      });
      res.json(items);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }

  async getById(req: Request, res: Response) {
    try {
      const item = await prisma.webImpactStat.findUnique({
        where: { id: parseInt(req.params.id as string) },
      });
      if (!item) return res.status(404).json({ error: 'Not found' });
      res.json(item);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  }

  async create(req: Request, res: Response) {
    try {
      const data = normalise(req.body);
      if (!data.label) return res.status(400).json({ error: 'Label is required' });
      if (!Number.isFinite(data.value)) return res.status(400).json({ error: 'Value must be a number' });
      const item = await prisma.webImpactStat.create({ data });
      res.status(201).json(item);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  }

  async update(req: Request, res: Response) {
    try {
      const data = normalise(req.body);
      if (data.value !== undefined && !Number.isFinite(data.value)) {
        return res.status(400).json({ error: 'Value must be a number' });
      }
      const item = await prisma.webImpactStat.update({
        where: { id: parseInt(req.params.id as string) },
        data,
      });
      res.json(item);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  }

  async delete(req: Request, res: Response) {
    try {
      await prisma.webImpactStat.delete({
        where: { id: parseInt(req.params.id as string) },
      });
      res.status(204).send();
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  }
}

export default new ImpactStatsController();
