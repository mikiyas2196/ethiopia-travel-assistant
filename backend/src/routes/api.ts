import crypto from 'crypto';
import { Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import * as authController from '../controllers/authController';
import * as chatController from '../controllers/chatController';
import * as documentController from '../controllers/documentController';
import * as knowledgeBaseController from '../controllers/knowledgeBaseController';
import * as userController from '../controllers/userController';

const router = Router();

const uploadDir = path.resolve(process.cwd(), 'storage', 'documents');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = file.originalname.split('.').pop()?.toLowerCase() || 'bin';
    cb(null, `${crypto.randomUUID()}.${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 75 * 1024 * 1024 }, // 75MB
});

// Public Chatbot & Tourism Exploration Routes
router.post('/chat', chatController.chat);
router.get('/chat/suggestions', chatController.suggestions);
router.get('/chat/history/:sessionId', chatController.history);
router.delete('/chat/session/:sessionId', chatController.clearSession);

// Authenticated User Chat Session
router.get('/chat/user-session', chatController.userSession);

// Knowledge Base Metadata & Statistics
router.get('/knowledge-base/statistics', knowledgeBaseController.statistics);
router.get('/knowledge-base/categories', knowledgeBaseController.categories);
router.post('/knowledge-base/categories', knowledgeBaseController.storeCategory);
router.delete('/knowledge-base/categories/:name', knowledgeBaseController.destroyCategory);

// Document Viewing & Download
router.get('/documents/:id/view', documentController.viewContent);
router.get('/documents/:id/download', documentController.downloadFile);

// Document Management Endpoints
router.get('/documents', documentController.index);
router.post('/documents', upload.single('file'), documentController.store);
router.get('/documents/:id', documentController.show);
router.put('/documents/:id', upload.single('file'), documentController.update);
router.post('/documents/:id', upload.single('file'), documentController.update);
router.delete('/documents/:id', documentController.destroy);
router.post('/documents/:id/reprocess', documentController.reprocess);

// User & Permission Management Endpoints (Admin only)
router.get('/admin/users', userController.index);
router.post('/admin/users', userController.store);
router.put('/admin/users/:id/permissions', userController.updatePermissions);
router.post('/admin/users/bulk-permissions', userController.updateBulkPermissions);
router.delete('/admin/users/:id', userController.destroy);

// Authentication Routes
router.post('/auth/login', authController.login);
router.post('/auth/register', authController.register);
router.post('/auth/logout', authController.logout);
router.get('/auth/user', authController.user);

export default router;
