import crypto from 'crypto';
import { Request, Response } from 'express';
import { getSupabase, resolveAuthenticatedUser } from '../config/supabase';
import { RAGService } from '../services/ragService';

const ragService = new RAGService();

export async function chat(req: Request, res: Response) {
  const question = typeof req.body?.question === 'string' ? req.body.question : '';
  const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : null;

  if (!question.trim() || question.length > 1000) {
    return res.status(422).json({
      success: false,
      message: 'Please provide a valid question (max 1000 characters).',
    });
  }

  const authedUser = await resolveAuthenticatedUser(req);
  const result = await ragService.ask(question, sessionId, authedUser?.id || null);

  return res.json(result);
}

export function suggestions(_req: Request, res: Response) {
  return res.json({
    success: true,
    suggestions: [
      'What are the major tourist attractions and UNESCO World Heritage sites in Ethiopia?',
      'Tell me about Lalibela and its historic rock-hewn churches.',
      'Where is Simien Mountains National Park located and what wildlife can be seen there?',
      'What activities and monasteries can tourists explore around Lake Tana?',
      'Which national parks and nature reserves are recorded in the knowledge base?',
      'What hotels, resorts, or accommodations are listed in Addis Ababa?',
      'Which travel agencies in Ethiopia can assist with tour bookings?',
      'What is the significance of Axum and the Tiya archaeological sites?',
    ],
  });
}

export async function history(req: Request, res: Response) {
  const sessionId = String(req.params.sessionId || '');
  const supabase = getSupabase();

  const { data: session } = await supabase
    .from('chat_sessions')
    .select('*')
    .eq('session_id', sessionId)
    .maybeSingle();

  if (!session) {
    return res.json({ success: true, messages: [] });
  }

  const authedUser = await resolveAuthenticatedUser(req);
  if (session.user_id && session.user_id !== authedUser?.id) {
    return res.status(403).json({
      success: false,
      message: 'This chat history is private to the account holder.',
      messages: [],
    });
  }

  const { data: messages } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('session_id', sessionId)
    .order('created_at', { ascending: true });

  return res.json({
    success: true,
    messages: messages || [],
  });
}

export async function userSession(req: Request, res: Response) {
  const authedUser = await resolveAuthenticatedUser(req);
  if (!authedUser) {
    return res.status(401).json({ success: false, message: 'Unauthenticated' });
  }

  const supabase = getSupabase();

  let { data: session } = await supabase
    .from('chat_sessions')
    .select('*')
    .eq('user_id', authedUser.id)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!session) {
    const newSessionId = `sess_u${authedUser.id}_${crypto.randomBytes(6).toString('hex')}`;
    const { data: created } = await supabase
      .from('chat_sessions')
      .insert({
        session_id: newSessionId,
        user_id: authedUser.id,
        title: 'New Conversation',
      })
      .select('*')
      .single();
    session = created;
  }

  const { data: messages } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('session_id', session.session_id)
    .order('created_at', { ascending: true });

  return res.json({
    success: true,
    session_id: session.session_id,
    messages: messages || [],
  });
}

export async function clearSession(req: Request, res: Response) {
  const sessionId = String(req.params.sessionId || '');
  const supabase = getSupabase();

  const { data: session } = await supabase
    .from('chat_sessions')
    .select('*')
    .eq('session_id', sessionId)
    .maybeSingle();

  if (session) {
    const authedUser = await resolveAuthenticatedUser(req);
    if (session.user_id && session.user_id !== authedUser?.id) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized to clear this session.',
      });
    }

    await supabase.from('chat_messages').delete().eq('session_id', sessionId);
    await supabase.from('chat_sessions').delete().eq('id', session.id);
  }

  return res.json({
    success: true,
    message: 'Chat session history cleared successfully.',
  });
}
