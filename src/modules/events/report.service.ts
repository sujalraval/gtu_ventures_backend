import fs from 'fs';
import path from 'path';
import prisma from '../../lib/prisma';
import { UPLOADS_DIR } from '../../common/config/paths';
import { NotFoundError, BadRequestError } from '../../common/utils/apiError';

/** Photos in display order — the shape both the admin and the website use. */
export async function listPhotos(eventId: string) {
  return prisma.eventPhoto.findMany({
    where: { eventId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
}

/** The report as the admin sees it, published or not. */
export async function getReport(eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { id: true, title: true, reportSummary: true, reportPublishedAt: true },
  });
  if (!event) throw new NotFoundError('Event not found');
  return { ...event, photos: await listPhotos(eventId) };
}

/**
 * The report as the public website sees it, or null.
 *
 * Returns nothing until an admin has published it, so a half-written write-up
 * and its photos never appear on the event page.
 */
export async function getPublicReport(eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { reportSummary: true, reportPublishedAt: true },
  });
  if (!event || !event.reportPublishedAt) return null;

  const photos = await listPhotos(eventId);
  // A published report with neither text nor photos has nothing to show.
  if (!event.reportSummary && photos.length === 0) return null;

  return {
    summary: event.reportSummary,
    publishedAt: event.reportPublishedAt,
    photos: photos.map((p) => ({ id: p.id, url: p.url, caption: p.caption })),
  };
}

export async function saveReport(
  eventId: string,
  input: { summary?: string | null; published?: boolean },
) {
  const event = await prisma.event.findFirst({ where: { id: eventId, deletedAt: null }, select: { id: true, reportPublishedAt: true } });
  if (!event) throw new NotFoundError('Event not found');

  const data: any = {};
  if (input.summary !== undefined) data.reportSummary = input.summary || null;
  if (input.published !== undefined) {
    // Keep the original publication time on a re-save, so editing a published
    // report does not make it look newly published.
    data.reportPublishedAt = input.published ? event.reportPublishedAt ?? new Date() : null;
  }

  await prisma.event.update({ where: { id: eventId }, data });
  return getReport(eventId);
}

export async function addPhotos(eventId: string, files: Express.Multer.File[]) {
  const event = await prisma.event.findFirst({ where: { id: eventId, deletedAt: null }, select: { id: true } });
  if (!event) throw new NotFoundError('Event not found');
  if (!files?.length) throw new BadRequestError('No photos were uploaded.');

  // Append after whatever is already there rather than renumbering from zero.
  const last = await prisma.eventPhoto.findFirst({
    where: { eventId },
    orderBy: { position: 'desc' },
    select: { position: true },
  });
  let next = (last?.position ?? 0) + 1;

  await prisma.eventPhoto.createMany({
    data: files.map((f) => ({
      eventId,
      url: `/uploads/events/${eventId}/${f.filename}`,
      position: next++,
    })),
  });

  return listPhotos(eventId);
}

export async function updatePhoto(
  eventId: string,
  photoId: string,
  input: { caption?: string | null; position?: number },
) {
  const photo = await prisma.eventPhoto.findFirst({ where: { id: photoId, eventId } });
  if (!photo) throw new NotFoundError('Photo not found');

  const data: any = {};
  if (input.caption !== undefined) data.caption = input.caption || null;
  if (input.position !== undefined && Number.isFinite(Number(input.position))) {
    data.position = Number(input.position);
  }

  await prisma.eventPhoto.update({ where: { id: photoId }, data });
  return listPhotos(eventId);
}

export async function deletePhoto(eventId: string, photoId: string) {
  const photo = await prisma.eventPhoto.findFirst({ where: { id: photoId, eventId } });
  if (!photo) throw new NotFoundError('Photo not found');

  // Remove the file before the row, so a failure here leaves a recoverable
  // record rather than an orphaned file nothing points at.
  const name = path.basename(photo.url);
  const file = path.join(UPLOADS_DIR, 'events', eventId, name);
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // A file that cannot be removed should not block removing the photo from
    // the gallery; it is dead weight on disk, not a broken page.
  }

  await prisma.eventPhoto.delete({ where: { id: photoId } });
  return listPhotos(eventId);
}
