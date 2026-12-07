// @ts-nocheck
import express from 'express';
const router = express.Router();
import mentorsController from './mentors.controller';
import { authenticate as authenticateToken } from '../../../common/middleware/auth.middleware';
const auditLog = (action) => (req: any, res: any, next: any) => next();

router.get('/', mentorsController.getAll);
// Declared before '/:id' so "all" is not read as an id. Authenticated, because
// unlike '/' it serves drafts and archived mentors.
router.get('/all', authenticateToken, mentorsController.getAllAdmin);
// Authenticated: this serves a single mentor whatever its publishState, and
// only the CMS edit form asks for one. The website reads the list at '/'.
router.get('/:id', authenticateToken, mentorsController.getOne);

router.post('/', authenticateToken, auditLog('Mentor'), mentorsController.create);
router.put('/:id', authenticateToken, auditLog('Mentor'), mentorsController.update);
router.delete('/:id', authenticateToken, auditLog('Mentor'), mentorsController.delete);

export default router;
