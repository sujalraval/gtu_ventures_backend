import { Router } from 'express';
import { ApplicationsController } from './applications.controller';
import { AssignmentController } from './assignment.controller';
import { StaffReviewController } from './staffReview.controller';
import { validate } from '../../common/middleware/validate.middleware';
import { bulkAssignRouteSchema, changeStageRouteSchema } from './assignment.schema';
import { authenticate, authorize, authorizePermission } from '../../common/middleware/auth.middleware';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { UPLOADS_DIR } from '../../common/config/paths';

const router = Router();

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // UPLOADS_DIR, not a relative 'uploads/applications'. The relative path
    // resolves inside the deployment directory, which the deploy rsyncs over
    // with --delete — every application document uploaded here was being
    // destroyed on the next push. See common/config/paths.ts.
    const uploadDir = path.join(UPLOADS_DIR, 'applications');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  },
});

/** Pitch decks are PDF-only; supporting documents may also be images. */
const ALLOWED_UPLOAD_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const upload = multer({
  storage,
  // Was unbounded: any authenticated user could fill the disk with one request.
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'pitchDeck' && file.mimetype !== 'application/pdf') {
      return cb(new Error('The pitch deck must be a PDF.'));
    }
    if (!ALLOWED_UPLOAD_TYPES.has(file.mimetype)) {
      return cb(new Error('Only PDF, JPEG, PNG and WebP files are accepted.'));
    }
    cb(null, true);
  },
});

/**
 * A separate, hardened uploader for the public application form.
 *
 * The authenticated `upload` above is behind a login; this one is not, so it
 * is capped at a single file and accepts only what an application actually
 * attaches. PowerPoint is allowed here because a pitch deck often arrives as
 * one.
 */
const PUBLIC_UPLOAD_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const publicUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (PUBLIC_UPLOAD_TYPES.has(file.mimetype)) return cb(null, true);
    cb(new Error('Only PDF, JPG, PNG or PowerPoint files are accepted'));
  },
});

// Public application entry: an applicant fills Form A and submits without
// logging in. The account is created from the form, then the existing
// authenticated flow takes over for everything afterwards.
//
// The consent wording the form must show. Public, like the form itself.
router.get('/public/consent-notice', ApplicationsController.consentNotice);

router.post('/public/form-a', ApplicationsController.submitPublicFormA);

// Applicants attach documents before the account exists. Uploads return a
// path which the submission then references, so nothing needs associating at
// upload time.
router.post(
  '/public/upload',
  publicUpload.single('file'),
  ApplicationsController.uploadDocument,
);

// Startup routes
router.get('/my', authenticate, authorize(['STARTUP']), ApplicationsController.getMyApplication);
router.get('/my/stats', authenticate, authorize(['STARTUP']), ApplicationsController.getMyStats);
router.post('/form-a', authenticate, authorize(['STARTUP']), ApplicationsController.submitFormA);
router.post('/form-b', authenticate, authorize(['STARTUP']), ApplicationsController.submitFormB);
router.post('/form-c', authenticate, authorize(['STARTUP']), ApplicationsController.submitFormC);
router.post('/upload', authenticate, authorize(['STARTUP', 'SUPER_ADMIN', 'ADMIN', 'STAFF']), upload.single('file'), ApplicationsController.uploadDocument);

// Admin routes
// The staff member's own workload. Dashboard, queue and report all derive the
// same review status from the same assignments, so a card and the list it opens
// cannot disagree. Scoped to the caller by the controller, not by a parameter.
const staffSelf = [authenticate, authorize(['STAFF', 'ADMIN', 'SUPER_ADMIN'])] as const;

router.get('/review/criteria', ...staffSelf, StaffReviewController.criteria);
router.get('/review/assessment-config', ...staffSelf, StaffReviewController.getAssessmentConfig);
router.put('/review/assessment-config', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'edit'), StaffReviewController.setAssessmentConfig);
router.get('/staff/dashboard', ...staffSelf, StaffReviewController.dashboard);
// The same handler under the name the dashboard brief uses — one derivation
// behind both, so the figures cannot drift apart.
router.get('/staff/dashboard-summary', ...staffSelf, StaffReviewController.dashboard);
router.get('/staff/queue', ...staffSelf, StaffReviewController.queue);
router.get('/staff/filter-options', ...staffSelf, StaffReviewController.filterOptions);
router.get('/staff/report', ...staffSelf, StaffReviewController.report);

router.post('/assignments/bulk', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'edit'), validate(bulkAssignRouteSchema), AssignmentController.bulkAssign);
router.post('/assignments/change-stage', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'edit'), validate(changeStageRouteSchema), AssignmentController.changeStage);
router.get('/assignments/stats', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), authorizePermission('applications', 'view'), AssignmentController.stats);
router.get('/assignments/reviewer-summary', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), authorizePermission('applications', 'view'), AssignmentController.reviewerSummary);
router.patch('/:id/assignment-status', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), AssignmentController.setMyStatus);

router.get('/staff/stats', authenticate, authorize(['STAFF']), authorizePermission('applications', 'view'), ApplicationsController.getStaffStats);
router.get('/staff/performance', authenticate, authorize(['STAFF', 'ADMIN', 'SUPER_ADMIN']), ApplicationsController.getStaffPerformance);
router.get('/staff/stream', authenticate, authorize(['STAFF', 'ADMIN', 'SUPER_ADMIN']), ApplicationsController.streamNotifications);
router.get('/stats', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'view'), ApplicationsController.getStats);
router.get('/', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), authorizePermission('applications', 'view'), ApplicationsController.getAll);
router.get('/:id', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), ApplicationsController.getById);
router.post('/:id/status', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'edit'), ApplicationsController.updateStatus);
router.post('/:id/approve', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'approve'), ApplicationsController.approve);
router.post('/:id/reject', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'approve'), ApplicationsController.reject);
// Onboarding decision — which requested scheme the startup proceeds in.
router.post('/:id/scheme-decision', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'edit'), ApplicationsController.decideScheme);
router.post('/:id/assign', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'edit'), ApplicationsController.assign);
router.post('/:id/review', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), authorizePermission('applications', 'edit'), ApplicationsController.submitReview);
router.post('/:id/verify-docs', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), authorizePermission('applications', 'edit'), ApplicationsController.updateVerifiedDocs);
router.post('/:id/email', authenticate, authorize(['SUPER_ADMIN', 'ADMIN', 'STAFF']), ApplicationsController.sendEmailToStartup);
router.post('/:id/graduate', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'approve'), ApplicationsController.markAsGraduated);
router.delete('/:id/graduate', authenticate, authorize(['SUPER_ADMIN', 'ADMIN']), authorizePermission('applications', 'approve'), ApplicationsController.revokeGraduation);

export default router;
