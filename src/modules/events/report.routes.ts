import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { ReportController } from './report.controller';
import { authenticate, authorize } from '../../common/middleware/auth.middleware';
import { UPLOADS_DIR } from '../../common/config/paths';

const router = Router({ mergeParams: true }); // mergeParams to access :eventId

const ADMIN = ['SUPER_ADMIN', 'ADMIN', 'STAFF'];

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // UPLOADS_DIR, never a relative path: the deploy rsyncs the application
    // directory with --delete, which would wipe every uploaded photo on the
    // next push. See common/config/paths.ts.
    const dir = path.join(UPLOADS_DIR, 'events', String((req.params as any).eventId));
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'photo-' + unique + path.extname(file.originalname));
  },
});

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage,
  // Event photographs come straight off a camera, so the per-file ceiling is
  // higher than the 10 MB used for application documents. Capped all the same:
  // an unbounded upload is a way to fill the disk.
  limits: { fileSize: 15 * 1024 * 1024, files: 30 },
  fileFilter: (req, file, cb) => {
    if (!PHOTO_TYPES.has(file.mimetype)) {
      return cb(new Error('Only JPEG, PNG and WebP images are accepted.'));
    }
    cb(null, true);
  },
});

router.get('/', authenticate, authorize(ADMIN), ReportController.get);
router.put('/', authenticate, authorize(ADMIN), ReportController.save);

router.post('/photos', authenticate, authorize(ADMIN), upload.array('photos', 30), ReportController.addPhotos);
router.patch('/photos/:photoId', authenticate, authorize(ADMIN), ReportController.updatePhoto);
router.delete('/photos/:photoId', authenticate, authorize(ADMIN), ReportController.deletePhoto);

export default router;
