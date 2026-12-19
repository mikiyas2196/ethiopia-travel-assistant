import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import {
  createAccessToken,
  extractTokenFromRequest,
  formatUserResponse,
  getSupabase,
  hashToken,
  resolveAuthenticatedUser,
} from '../config/supabase';
import { UserRecord } from '../types';

export async function register(req: Request, res: Response) {
  const { name, email, password } = req.body || {};

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ message: 'The name field is required.', errors: { name: ['Name is required.'] } });
  }
  if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(422).json({ message: 'Please provide a valid email address.', errors: { email: ['Valid email is required.'] } });
  }
  if (!password || typeof password !== 'string' || password.length < 6) {
    return res.status(422).json({
      message: 'Password must be at least 6 characters.',
      errors: { password: ['Password must be at least 6 characters.'] },
    });
  }

  const supabase = getSupabase();
  const cleanEmail = email.trim().toLowerCase();

  const { data: existing } = await supabase
    .from('users')
    .select('id')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (existing) {
    return res.status(422).json({
      message: 'The email has already been taken.',
      errors: { email: ['The email has already been taken.'] },
    });
  }

  const hashedPassword = await bcrypt.hash(password, 12);

  const { data: user, error } = await supabase
    .from('users')
    .insert({
      name: name.trim(),
      email: cleanEmail,
      password: hashedPassword,
      role: 'user',
      can_view_documents: false,
      can_add_documents: false,
      can_edit_documents: false,
      can_delete_documents: false,
    })
    .select('*')
    .single();

  if (error || !user) {
    return res.status(500).json({ success: false, message: error?.message || 'Registration failed.' });
  }

  const token = await createAccessToken(user.id, 'auth-token');

  return res.status(201).json({
    success: true,
    message: 'Registration successful.',
    token,
    user: formatUserResponse(user as UserRecord),
  });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(422).json({
      message: 'Email and password are required.',
      errors: { email: ['Email and password are required.'] },
    });
  }

  const supabase = getSupabase();
  const { data: user } = await supabase
    .from('users')
    .select('*')
    .eq('email', String(email).trim().toLowerCase())
    .maybeSingle();

  if (!user) {
    return res.status(422).json({
      message: 'The provided credentials do not match our records.',
      errors: { email: ['The provided credentials do not match our records.'] },
    });
  }

  const passwordMatches = await bcrypt.compare(String(password), user.password);
  if (!passwordMatches) {
    return res.status(422).json({
      message: 'The provided credentials do not match our records.',
      errors: { email: ['The provided credentials do not match our records.'] },
    });
  }

  const token = await createAccessToken(user.id, 'auth-token');

  return res.json({
    success: true,
    message: 'Login successful',
    token,
    user: formatUserResponse(user as UserRecord),
  });
}

export async function logout(req: Request, res: Response) {
  try {
    const plainToken = extractTokenFromRequest(req);
    if (plainToken) {
      const supabase = getSupabase();
      const parts = plainToken.split('|');
      const secretPart = parts.length === 2 ? parts[1] : plainToken;
      await supabase.from('personal_access_tokens').delete().eq('token', hashToken(secretPart));
    }
  } catch {
    // Allow silent logout cleanup
  }

  return res.json({
    success: true,
    message: 'Logged out successfully',
  });
}

export async function user(req: Request, res: Response) {
  const authed = await resolveAuthenticatedUser(req);
  if (!authed) {
    return res.status(401).json({ message: 'Unauthenticated.' });
  }

  return res.json({
    success: true,
    user: formatUserResponse(authed),
  });
}
