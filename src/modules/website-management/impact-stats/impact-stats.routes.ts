// @ts-nocheck
import express from 'express';
const router = express.Router();
import controller from './impact-stats.controller';
import { authenticate as protect } from '../../../common/middleware/auth.middleware';

// Public: the website's home page reads this on every visit.
router.get('/', controller.getPublished);

// `/all` is declared before `/:id` so Express does not treat "all" as an id.
router.get('/all', protect, controller.getAll);
router.get('/:id', protect, controller.getById);

router.post('/', protect, controller.create);
router.put('/:id', protect, controller.update);
router.delete('/:id', protect, controller.delete);

export default router;
