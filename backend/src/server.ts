import 'dotenv/config';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { getSupabase } from './config/supabase';
import apiRouter from './routes/api';
import { runSeed } from './scripts/seed';

const app = express();
const PORT = parseInt(process.env.PORT || '8000', 10);

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, true);
      }
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health check (performs a lightweight Supabase query to keep free-tier DB active)
app.get('/health', async (_req: Request, res: Response) => {
  try {
    const { error } = await getSupabase().from('categories').select('id').limit(1);
    if (error) {
      return res.status(500).json({ status: 'error', runtime: 'node.js', database: error.message });
    }
    return res.json({ status: 'ok', runtime: 'node.js', database: 'supabase' });
  } catch (err: unknown) {
    return res.status(500).json({
      status: 'error',
      runtime: 'node.js',
      database: err instanceof Error ? err.message : 'unavailable',
    });
  }
});

// Mount API routes
app.use('/api', apiRouter);

// Global error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('Unhandled API Error:', message);
  res.status(500).json({
    success: false,
    message,
  });
});

app.listen(PORT, () => {
  console.info(`Ethiopian Tourist Destination Assistant API (Node.js + Supabase) listening on http://localhost:${PORT}`);

  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    runSeed().catch((err) => {
      console.warn('Startup auto-seed skipped:', err instanceof Error ? err.message : err);
    });
  } else {
    console.warn('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not yet configured in backend/.env.');
  }
});
