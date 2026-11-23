import express from 'express';
import {
  getSettings,
  updateSettings,
  uploadLogo
} from '../controllers/settingsController.js';
import { protect, authorize } from '../middleware/auth.js';
import upload from '../middleware/upload.js';

const router = express.Router();

// Settings routes
router.get('/', protect, getSettings);
router.put('/', protect, authorize('admin'), updateSettings);
router.post('/logo', protect, authorize('admin'), upload.single('logo'), uploadLogo);

export default router;
