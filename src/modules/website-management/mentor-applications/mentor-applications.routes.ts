import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { MentorApplicationsController } from './mentor-applications.controller';
import { authenticate, authorize } from '../../../common/middleware/auth.middleware';
import { UPLOADS_DIR } from '../../../common/config/paths';

const router = Router();

const ADMIN = ['SUPER_ADMIN', 'ADMIN', 'STAFF'];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    // UPLOADS_DIR, never a relative path: the deploy rsyncs the application
    // directory with --delete, which would wipe uploaded photos on the next
    // push. See common/config/paths.ts.
    const dir = path.join(UPLOADS_DIR, 'mentors');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'mentor-' + unique + path.extname(file.originalname));
  },
});

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage,
  // A headshot. Small ceiling, and only one file — this endpoint is open to the
  // public, so it is the one place where an unbounded upload would be a way to
  // fill the disk without signing in.
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!PHOTO_TYPES.has(file.mimetype)) {
      return cb(new Error('Only JPEG, PNG and WebP images are accepted.'));
    }
    cb(null, true);
  },
});

// Public: the mentor onboarding form on the website.
router.post('/apply', upload.single('photo'), MentorApplicationsController.submit);

// Everything below is the admin review queue.
router.get('/', authenticate, authorize(ADMIN), MentorApplicationsController.list);
// Declared before '/:id' so "counts" is not read as an id.
router.get('/counts', authenticate, authorize(ADMIN), MentorApplicationsController.counts);
router.get('/:id', authenticate, authorize(ADMIN), MentorApplicationsController.get);

router.post('/:id/approve', authenticate, authorize(ADMIN), MentorApplicationsController.approve);
router.post('/:id/reject', authenticate, authorize(ADMIN), MentorApplicationsController.reject);
router.post('/:id/reopen', authenticate, authorize(ADMIN), MentorApplicationsController.reopen);

export default router;
