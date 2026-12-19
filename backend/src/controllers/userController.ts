import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import { formatUserResponse, getSupabase, isAdmin, resolveUser } from '../config/supabase';
import { UserRecord } from '../types';

export async function index(req: Request, res: Response) {
  const currentUser = await resolveUser(req);
  if (!currentUser || !isAdmin(currentUser)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Administrator access required.',
    });
  }

  const supabase = getSupabase();
  const { data: users } = await supabase
    .from('users')
    .select('*')
    .order('id', { ascending: true });

  return res.json({
    success: true,
    users: (users || []).map((u) => formatUserResponse(u as UserRecord, true)),
  });
}

export async function store(req: Request, res: Response) {
  const currentUser = await resolveUser(req);
  if (!currentUser || !isAdmin(currentUser)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Administrator access required.',
    });
  }

  const {
    name,
    email,
    password,
    role = 'user',
    can_view_documents = false,
    can_add_documents = false,
    can_edit_documents = false,
    can_delete_documents = false,
  } = req.body || {};

  if (!name || !email || !password || String(password).length < 6) {
    return res.status(422).json({
      success: false,
      message: 'Name, valid email, and password (min 6 characters) are required.',
    });
  }

  const supabase = getSupabase();
  const cleanEmail = String(email).trim().toLowerCase();

  const { data: existing } = await supabase
    .from('users')
    .select('id')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (existing) {
    return res.status(422).json({
      success: false,
      message: 'Email address is already registered.',
    });
  }

  const isAdminRole = role === 'admin';
  const hashedPassword = await bcrypt.hash(String(password), 12);

  const { data: user, error } = await supabase
    .from('users')
    .insert({
      name: String(name).trim(),
      email: cleanEmail,
      password: hashedPassword,
      role: isAdminRole ? 'admin' : 'user',
      can_view_documents: isAdminRole || Boolean(can_view_documents),
      can_add_documents: isAdminRole || Boolean(can_add_documents),
      can_edit_documents: isAdminRole || Boolean(can_edit_documents),
      can_delete_documents: isAdminRole || Boolean(can_delete_documents),
    })
    .select('*')
    .single();

  if (error || !user) {
    return res.status(500).json({ success: false, message: error?.message || 'Failed to create user.' });
  }

  return res.status(201).json({
    success: true,
    message: `User '${user.name}' created successfully.`,
    user: formatUserResponse(user as UserRecord, true),
  });
}

export async function updatePermissions(req: Request, res: Response) {
  const currentUser = await resolveUser(req);
  if (!currentUser || !isAdmin(currentUser)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Administrator access required.',
    });
  }

  const targetId = parseInt(String(req.params.id), 10);
  const supabase = getSupabase();

  const { data: targetUser } = await supabase
    .from('users')
    .select('*')
    .eq('id', targetId)
    .maybeSingle();

  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  if (targetUser.id === 1 && currentUser.id !== 1) {
    return res.status(403).json({
      success: false,
      message: 'Cannot modify primary administrator account.',
    });
  }

  const {
    role,
    can_view_documents,
    can_add_documents,
    can_edit_documents,
    can_delete_documents,
  } = req.body || {};

  const nextRole = role || targetUser.role;
  const isAdminRole = nextRole === 'admin' || targetUser.id === 1;

  const { data: updated, error } = await supabase
    .from('users')
    .update({
      role: isAdminRole ? 'admin' : nextRole,
      can_view_documents: isAdminRole || Boolean(can_view_documents),
      can_add_documents: isAdminRole || Boolean(can_add_documents),
      can_edit_documents: isAdminRole || Boolean(can_edit_documents),
      can_delete_documents: isAdminRole || Boolean(can_delete_documents),
      updated_at: new Date().toISOString(),
    })
    .eq('id', targetId)
    .select('*')
    .single();

  if (error || !updated) {
    return res.status(500).json({ success: false, message: error?.message || 'Failed to update permissions.' });
  }

  return res.json({
    success: true,
    message: `Permissions updated successfully for ${updated.name}.`,
    user: formatUserResponse(updated as UserRecord),
  });
}

export async function destroy(req: Request, res: Response) {
  const currentUser = await resolveUser(req);
  if (!currentUser || !isAdmin(currentUser)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Administrator access required.',
    });
  }

  const targetId = parseInt(String(req.params.id), 10);
  if (targetId === currentUser.id || targetId === 1) {
    return res.status(400).json({
      success: false,
      message: 'You cannot delete your own account or the primary administrator.',
    });
  }

  const supabase = getSupabase();
  const { data: targetUser } = await supabase
    .from('users')
    .select('id, name')
    .eq('id', targetId)
    .maybeSingle();

  if (!targetUser) {
    return res.status(404).json({ success: false, message: 'User not found.' });
  }

  await supabase.from('personal_access_tokens').delete().eq('user_id', targetId);
  await supabase.from('users').delete().eq('id', targetId);

  return res.json({
    success: true,
    message: `User '${targetUser.name}' has been deleted.`,
  });
}

export async function updateBulkPermissions(req: Request, res: Response) {
  const currentUser = await resolveUser(req);
  if (!currentUser || !isAdmin(currentUser)) {
    return res.status(403).json({
      success: false,
      message: 'Unauthorized: Administrator access required.',
    });
  }

  const {
    user_ids,
    target_all,
    action = 'custom',
    can_view_documents,
    can_add_documents,
    can_edit_documents,
    can_delete_documents,
  } = req.body || {};

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (action === 'grant_all') {
    updates.can_view_documents = true;
    updates.can_add_documents = true;
    updates.can_edit_documents = true;
    updates.can_delete_documents = true;
  } else if (action === 'revoke_all') {
    updates.can_view_documents = false;
    updates.can_add_documents = false;
    updates.can_edit_documents = false;
    updates.can_delete_documents = false;
  } else {
    if (can_view_documents !== undefined) updates.can_view_documents = Boolean(can_view_documents);
    if (can_add_documents !== undefined) updates.can_add_documents = Boolean(can_add_documents);
    if (can_edit_documents !== undefined) updates.can_edit_documents = Boolean(can_edit_documents);
    if (can_delete_documents !== undefined) updates.can_delete_documents = Boolean(can_delete_documents);
  }

  const supabase = getSupabase();
  let query = supabase.from('users').update(updates).neq('id', 1);

  if (!target_all && Array.isArray(user_ids) && user_ids.length > 0) {
    query = query.in('id', user_ids);
  }

  await query;

  return res.json({
    success: true,
    message: 'Bulk permissions updated successfully.',
  });
}
