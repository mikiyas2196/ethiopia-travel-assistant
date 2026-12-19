import { createClient, SupabaseClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { Request } from 'express';
import { UserRecord } from '../types';

let supabaseClient: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (supabaseClient) return supabaseClient;

  let url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (url) {
    url = url.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  }

  if (!url || !key) {
    throw new Error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in backend/.env. Please configure your Supabase credentials.'
    );
  }

  supabaseClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return supabaseClient;
}

export function isAdmin(user: UserRecord | null | undefined): boolean {
  if (!user) return false;
  return user.role === 'admin' || user.id === 1;
}

export function canViewDocuments(user: UserRecord | null | undefined): boolean {
  if (!user) return false;
  return isAdmin(user) || Boolean(user.can_view_documents);
}

export function canAddDocuments(user: UserRecord | null | undefined): boolean {
  if (!user) return false;
  return isAdmin(user) || Boolean(user.can_add_documents);
}

export function canEditDocuments(user: UserRecord | null | undefined): boolean {
  if (!user) return false;
  return isAdmin(user) || Boolean(user.can_edit_documents);
}

export function canDeleteDocuments(user: UserRecord | null | undefined): boolean {
  if (!user) return false;
  return isAdmin(user) || Boolean(user.can_delete_documents);
}

export function formatUserResponse(user: UserRecord, includeCreatedAt = false) {
  const base: Record<string, unknown> = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    is_admin: isAdmin(user),
    can_view_documents: canViewDocuments(user),
    can_add_documents: canAddDocuments(user),
    can_edit_documents: canEditDocuments(user),
    can_delete_documents: canDeleteDocuments(user),
  };

  if (includeCreatedAt) {
    base.created_at = user.created_at;
  }

  return base;
}

export function hashToken(plainToken: string): string {
  return crypto.createHash('sha256').update(plainToken).digest('hex');
}

export async function createAccessToken(userId: number, name = 'auth-token'): Promise<string> {
  const supabase = getSupabase();
  const rawSecret = crypto.randomBytes(32).toString('hex');
  const hashed = hashToken(rawSecret);

  const { data, error } = await supabase
    .from('personal_access_tokens')
    .insert({
      user_id: userId,
      name,
      token: hashed,
    })
    .select('id')
    .single();

  if (error || !data) {
    throw new Error(`Failed to create access token: ${error?.message || 'Unknown error'}`);
  }

  return `${data.id}|${rawSecret}`;
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (typeof req.body?.token === 'string' && req.body.token) {
    return req.body.token.trim();
  }
  if (typeof req.query?.token === 'string' && req.query.token) {
    return req.query.token.trim();
  }
  const xAuth = req.headers['x-auth-token'];
  if (typeof xAuth === 'string' && xAuth) {
    return xAuth.trim();
  }
  return null;
}

/**
 * Resolve ONLY an actually authenticated user from the Bearer/query/header token (no admin fallback).
 */
export async function resolveAuthenticatedUser(req: Request): Promise<UserRecord | null> {
  const plainToken = extractTokenFromRequest(req);
  if (!plainToken) return null;

  const supabase = getSupabase();
  const parts = plainToken.split('|');
  const secretPart = parts.length === 2 ? parts[1] : plainToken;
  const hashed = hashToken(secretPart);

  const { data: tokenRow } = await supabase
    .from('personal_access_tokens')
    .select('id, user_id')
    .eq('token', hashed)
    .maybeSingle();

  if (!tokenRow) return null;

  const { data: user } = await supabase
    .from('users')
    .select('*')
    .eq('id', tokenRow.user_id)
    .maybeSingle();

  if (!user) return null;

  // Update last_used_at asynchronously without blocking
  void supabase
    .from('personal_access_tokens')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', tokenRow.id);

  return user as UserRecord;
}

/**
 * Resolve authenticated user, falling back to admin if no token is provided (for system-level operations).
 */
export async function resolveUser(req: Request): Promise<UserRecord | null> {
  const authed = await resolveAuthenticatedUser(req);
  if (authed) return authed;

  const supabase = getSupabase();
  const { data: admin } = await supabase
    .from('users')
    .select('*')
    .eq('role', 'admin')
    .order('id', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (admin) return admin as UserRecord;

  const { data: firstUser } = await supabase
    .from('users')
    .select('*')
    .order('id', { ascending: true })
    .limit(1)
    .maybeSingle();

  return (firstUser as UserRecord) || null;
}
