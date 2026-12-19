import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { getSupabase } from '../config/supabase';

dotenv.config();

const DEFAULT_CATEGORIES = [
  'UNESCO World Heritage & Historic Sites',
  'National Parks, Wildlife & Nature Reserves',
  'Lakes, Waterfalls, Mountains & Scenery',
  'Cities, Museums, Parks & Cultural Experiences',
  'Hotels, Resorts & Travel Agencies',
];

export async function runSeed(): Promise<void> {
  const supabase = getSupabase();

  // 1. Seed default administrator
  const adminEmail = 'admin@ethiopiatravel.com';
  const { data: existingAdmin } = await supabase
    .from('users')
    .select('id')
    .eq('email', adminEmail)
    .maybeSingle();

  if (!existingAdmin) {
    const hashedPassword = await bcrypt.hash('admin123456', 12);
    const { error } = await supabase.from('users').insert({
      name: 'Administrator',
      email: adminEmail,
      password: hashedPassword,
      role: 'admin',
      can_view_documents: true,
      can_add_documents: true,
      can_edit_documents: true,
      can_delete_documents: true,
    });

    if (error) {
      throw new Error(`Failed to seed admin user: ${error.message}`);
    }
    console.info('Seeded default administrator (admin@ethiopiatravel.com).');
  }

  // 2. Seed default categories
  for (const name of DEFAULT_CATEGORIES) {
    await supabase.from('categories').upsert({ name }, { onConflict: 'name' });
  }
}

if (require.main === module) {
  runSeed()
    .then(() => {
      console.info('Supabase seed completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
