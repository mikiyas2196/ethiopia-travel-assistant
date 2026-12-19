import { Request, Response } from 'express';
import {
  canAddDocuments,
  canViewDocuments,
  getSupabase,
  isAdmin,
  resolveAuthenticatedUser,
  resolveUser,
} from '../config/supabase';

const DEFAULT_CATEGORIES = [
  'UNESCO World Heritage & Historic Sites',
  'National Parks, Wildlife & Nature Reserves',
  'Lakes, Waterfalls, Mountains & Scenery',
  'Cities, Museums, Parks & Cultural Experiences',
  'Hotels, Resorts & Travel Agencies',
];

export async function statistics(req: Request, res: Response) {
  const authedUser = await resolveAuthenticatedUser(req);
  const allowRecentDocs = canViewDocuments(authedUser);
  const supabase = getSupabase();

  const [{ data: docs }, { count: totalChunks }, { count: totalEmbeddings }] = await Promise.all([
    supabase
      .from('documents')
      .select('id, title, category, file_type, processing_status, chunk_count, created_at')
      .order('created_at', { ascending: false }),
    supabase.from('document_chunks').select('id', { count: 'exact', head: true }),
    supabase.from('embeddings').select('id', { count: 'exact', head: true }),
  ]);

  const allDocs = docs || [];
  const totalDocuments = allDocs.length;
  const completedDocuments = allDocs.filter((d) => d.processing_status === 'completed').length;
  const pendingDocuments = allDocs.filter(
    (d) => d.processing_status === 'pending' || d.processing_status === 'processing'
  ).length;
  const failedDocuments = allDocs.filter((d) => d.processing_status === 'failed').length;

  const categoriesBreakdown: Record<string, number> = {};
  const fileTypesBreakdown: Record<string, number> = {};

  for (const d of allDocs) {
    if (d.category) {
      categoriesBreakdown[d.category] = (categoriesBreakdown[d.category] || 0) + 1;
    }
    if (d.file_type) {
      fileTypesBreakdown[d.file_type] = (fileTypesBreakdown[d.file_type] || 0) + 1;
    }
  }

  const recentDocuments = allowRecentDocs ? allDocs.slice(0, 5) : [];

  return res.json({
    success: true,
    statistics: {
      total_documents: totalDocuments,
      completed_documents: completedDocuments,
      pending_documents: pendingDocuments,
      failed_documents: failedDocuments,
      total_chunks: totalChunks || 0,
      total_embeddings: totalEmbeddings || 0,
      categories_breakdown: categoriesBreakdown,
      file_types_breakdown: fileTypesBreakdown,
      recent_documents: recentDocuments,
    },
  });
}

export async function categories(_req: Request, res: Response) {
  const supabase = getSupabase();

  const { data: catRows } = await supabase
    .from('categories')
    .select('name')
    .neq('name', 'Other')
    .order('name', { ascending: true });

  let dbCategories = (catRows || []).map((c) => c.name);

  if (dbCategories.length === 0) {
    for (const cat of DEFAULT_CATEGORIES) {
      await supabase.from('categories').upsert({ name: cat }, { onConflict: 'name' });
    }
    dbCategories = [...DEFAULT_CATEGORIES];
  }

  const { data: docRows } = await supabase
    .from('documents')
    .select('category')
    .not('category', 'is', null)
    .neq('category', '')
    .neq('category', 'Other');

  const docCategories = (docRows || []).map((d) => d.category as string);
  const merged = Array.from(new Set([...dbCategories, ...docCategories]))
    .filter((c) => c && c.trim().toLowerCase() !== 'other')
    .sort((a, b) => a.localeCompare(b));

  return res.json({
    success: true,
    categories: merged,
  });
}

export async function storeCategory(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || (!isAdmin(user) && !canAddDocuments(user))) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Only administrators or authorized users can create new categories.',
    });
  }

  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : null;

  if (rawName.length < 2 || rawName.length > 120) {
    return res.status(422).json({
      success: false,
      message: 'Category name must be between 2 and 120 characters.',
    });
  }

  if (rawName.toLowerCase() === 'other') {
    return res.status(422).json({
      success: false,
      message: "'Other' is not allowed. Please enter a descriptive category name for your documents.",
    });
  }

  const supabase = getSupabase();
  const { data: existingRows } = await supabase
    .from('categories')
    .select('name')
    .ilike('name', rawName)
    .limit(1);

  if (existingRows && existingRows.length > 0) {
    const { data: allCats } = await supabase
      .from('categories')
      .select('name')
      .neq('name', 'Other')
      .order('name');
    return res.json({
      success: true,
      message: `Category '${existingRows[0].name}' already exists.`,
      category: existingRows[0].name,
      categories: (allCats || []).map((c) => c.name),
    });
  }

  const { data: created, error } = await supabase
    .from('categories')
    .insert({ name: rawName, description })
    .select('name')
    .single();

  if (error || !created) {
    return res.status(500).json({ success: false, message: error?.message || 'Failed to create category.' });
  }

  const { data: allCats } = await supabase
    .from('categories')
    .select('name')
    .neq('name', 'Other')
    .order('name');

  return res.status(201).json({
    success: true,
    message: `Category '${created.name}' created successfully.`,
    category: created.name,
    categories: (allCats || []).map((c) => c.name),
  });
}

export async function destroyCategory(req: Request, res: Response) {
  const user = await resolveUser(req);
  if (!user || !isAdmin(user)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Only administrators can delete categories.',
    });
  }

  const decodedName = decodeURIComponent(String(req.params.name || ''));
  const supabase = getSupabase();

  const { count } = await supabase
    .from('documents')
    .select('id', { count: 'exact', head: true })
    .eq('category', decodedName);

  if (count && count > 0) {
    return res.status(422).json({
      success: false,
      message: `Cannot delete category '${decodedName}' because ${count} document(s) are assigned to it.`,
    });
  }

  await supabase.from('categories').delete().eq('name', decodedName);

  const { data: allCats } = await supabase
    .from('categories')
    .select('name')
    .neq('name', 'Other')
    .order('name');

  return res.json({
    success: true,
    message: `Category '${decodedName}' removed successfully.`,
    categories: (allCats || []).map((c) => c.name),
  });
}
