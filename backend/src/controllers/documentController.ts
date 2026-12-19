import fs from 'fs';
import { Request, Response } from 'express';
import {
  canAddDocuments,
  canDeleteDocuments,
  canEditDocuments,
  canViewDocuments,
  getSupabase,
  resolveUser,
} from '../config/supabase';
import { DocumentProcessingService, resolveStoredFilePath } from '../services/documentProcessingService';
import { ExcelExtractionService } from '../services/excelExtractionService';
import { DocumentRecord } from '../types';

const processor = new DocumentProcessingService();
const excelExtractor = new ExcelExtractionService();

function sanitizeFilename(name: string, fallback: string): string {
  const cleaned = (name || fallback).replace(/[\r\n\0]/g, '');
  return cleaned.replace(/[^\x20-\x7E]/g, '_').replace(/["\\/;]/g, '_');
}

export async function index(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !canViewDocuments(user)) {
    return res.status(403).json({
      success: false,
      message: 'You do not have permission to view knowledge base documents.',
    });
  }

  const supabase = getSupabase();
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
  const perPage = Math.max(1, parseInt(String(req.query.per_page || '15'), 10));
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from('documents')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);

  if (req.query.category) {
    query = query.eq('category', String(req.query.category));
  }
  if (req.query.file_type) {
    query = query.eq('file_type', String(req.query.file_type).toLowerCase());
  }
  if (req.query.status) {
    query = query.eq('processing_status', String(req.query.status));
  }
  if (req.query.search) {
    const s = String(req.query.search).trim();
    query = query.or(`title.ilike.%${s}%,original_filename.ilike.%${s}%,description.ilike.%${s}%`);
  }

  const { data, count, error } = await query;
  if (error) {
    return res.status(500).json({ success: false, message: error.message });
  }

  const total = count || 0;
  const lastPage = Math.max(1, Math.ceil(total / perPage));

  return res.json({
    success: true,
    data: data || [],
    meta: {
      current_page: page,
      last_page: lastPage,
      per_page: perPage,
      total,
    },
  });
}

export async function store(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !canAddDocuments(user)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to upload documents to the knowledge base.',
    });
  }

  const file = req.file;
  const { title, description, category, source_name, source_url } = req.body || {};

  if (!title || !category || !file) {
    return res.status(422).json({
      message: 'Title, category, and file are required.',
    });
  }

  const ext = file.originalname.split('.').pop()?.toLowerCase() || '';
  if (!['pdf', 'xlsx', 'xls', 'csv'].includes(ext)) {
    await fs.promises.unlink(file.path).catch(() => {});
    return res.status(422).json({
      message: 'The file must be a file of type: pdf, xlsx, xls, csv.',
      errors: { file: ['The file must be a file of type: pdf, xlsx, xls, csv.'] },
    });
  }

  const storedFilePath = `documents/${file.filename}`;
  const supabase = getSupabase();

  const { data: doc, error } = await supabase
    .from('documents')
    .insert({
      title: String(title).trim(),
      description: description ? String(description).trim() : null,
      category: String(category).trim(),
      original_filename: file.originalname,
      stored_file_path: storedFilePath,
      file_type: ext,
      file_size: file.size,
      processing_status: 'pending',
      source_name: source_name ? String(source_name).trim() : null,
      source_url: source_url ? String(source_url).trim() : null,
    })
    .select('*')
    .single();

  if (error || !doc) {
    return res.status(500).json({ success: false, message: error?.message || 'Failed to save document.' });
  }

  // Trigger asynchronous background processing
  setImmediate(() => {
    void processor.process(doc.id);
  });

  return res.status(201).json({
    success: true,
    message: 'Document uploaded successfully. Processing chunks and embeddings in background.',
    document: doc,
  });
}

export async function show(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !canViewDocuments(user)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to view knowledge base documents.',
    });
  }

  const id = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: doc } = await supabase
    .from('documents')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  const { data: chunks } = await supabase
    .from('document_chunks')
    .select('*')
    .eq('document_id', id)
    .order('chunk_index', { ascending: true })
    .limit(10);

  return res.json({
    success: true,
    document: doc,
    chunks_preview: chunks || [],
  });
}

export async function update(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || (!canEditDocuments(user) && !canAddDocuments(user))) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to edit documents.',
    });
  }

  const id = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: existingDoc } = await supabase
    .from('documents')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!existingDoc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const { title, description, category, source_name, source_url } = req.body || {};

  if (title !== undefined) updates.title = String(title).trim();
  if (description !== undefined) updates.description = description ? String(description).trim() : null;
  if (category !== undefined) updates.category = String(category).trim();
  if (source_name !== undefined) updates.source_name = source_name ? String(source_name).trim() : null;
  if (source_url !== undefined) updates.source_url = source_url ? String(source_url).trim() : null;

  let reprocessNeeded = false;
  const file = req.file;

  if (file) {
    const ext = file.originalname.split('.').pop()?.toLowerCase() || '';
    if (!['pdf', 'xlsx', 'xls', 'csv'].includes(ext)) {
      await fs.promises.unlink(file.path).catch(() => {});
      return res.status(422).json({
        message: 'The file must be a file of type: pdf, xlsx, xls, csv.',
      });
    }

    const oldPath = resolveStoredFilePath(existingDoc.stored_file_path);
    if (fs.existsSync(oldPath)) {
      await fs.promises.unlink(oldPath).catch(() => {});
    }

    updates.stored_file_path = `documents/${file.filename}`;
    updates.original_filename = file.originalname;
    updates.file_type = ext;
    updates.file_size = file.size;
    updates.processing_status = 'pending';
    updates.processing_error = null;
    reprocessNeeded = true;
  }

  const { data: updatedDoc, error } = await supabase
    .from('documents')
    .update(updates)
    .eq('id', id)
    .select('*')
    .single();

  if (error || !updatedDoc) {
    return res.status(500).json({ success: false, message: error?.message || 'Failed to update document.' });
  }

  if (reprocessNeeded) {
    setImmediate(() => {
      void processor.process(id);
    });
  }

  return res.json({
    success: true,
    message: reprocessNeeded
      ? 'Document updated successfully. Background processing started.'
      : 'Document metadata updated successfully.',
    document: updatedDoc,
  });
}

export async function destroy(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !canDeleteDocuments(user)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to delete documents.',
    });
  }

  const id = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: doc } = await supabase
    .from('documents')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  await processor.deleteDocument(doc as DocumentRecord);

  return res.json({
    success: true,
    message: 'Document and associated embeddings deleted successfully.',
  });
}

export async function reprocess(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || (!canEditDocuments(user) && !canAddDocuments(user))) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to reprocess documents.',
    });
  }

  const id = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: doc } = await supabase
    .from('documents')
    .update({
      processing_status: 'pending',
      processing_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  setImmediate(() => {
    void processor.process(id);
  });

  return res.json({
    success: true,
    message: 'Document reprocessing initiated in the background.',
    document: doc,
  });
}

export async function viewContent(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !canViewDocuments(user)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to view documents.',
    });
  }

  const id = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: doc } = await supabase
    .from('documents')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  const absolutePath = resolveStoredFilePath(doc.stored_file_path);
  if (!fs.existsSync(absolutePath)) {
    return res.status(404).json({
      success: false,
      message: 'The physical document file was not found on the server.',
    });
  }

  const fileType = String(doc.file_type).toLowerCase();
  const safeName = sanitizeFilename(doc.original_filename, `document_${doc.id}.${fileType}`);

  if (fileType === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.sendFile(absolutePath);
  }

  if (req.query.raw === '1' || req.query.download === '1') {
    return res.download(absolutePath, safeName);
  }

  try {
    const structured = excelExtractor.getStructuredData(absolutePath, fileType);
    return res.json({
      success: true,
      type: 'spreadsheet',
      document: {
        id: doc.id,
        title: doc.title,
        category: doc.category,
        original_filename: doc.original_filename,
        file_type: doc.file_type,
        file_size: doc.file_size,
        chunk_count: doc.chunk_count,
        created_at: doc.created_at,
      },
      data: structured,
    });
  } catch (err: unknown) {
    return res.status(500).json({
      success: false,
      message: `Failed to parse spreadsheet for browser viewing: ${err instanceof Error ? err.message : err}`,
    });
  }
}

export async function downloadFile(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !canViewDocuments(user)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: You do not have permission to download documents.',
    });
  }

  const id = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: doc } = await supabase
    .from('documents')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  const absolutePath = resolveStoredFilePath(doc.stored_file_path);
  if (!fs.existsSync(absolutePath)) {
    return res.status(404).json({
      success: false,
      message: 'The physical file was not found on the server.',
    });
  }

  const safeName = sanitizeFilename(doc.original_filename, `document_${doc.id}.${doc.file_type}`);
  return res.download(absolutePath, safeName);
}
