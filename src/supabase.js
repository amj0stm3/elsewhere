import { createClient } from '@supabase/supabase-js';

function createAuthClient(url, key) {
  if (!URL.canParse(url) || !/^sb_publishable_[\w-]+$/.test(key)) return null;
  if (new URL(url).protocol !== 'https:') return null;

  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

export const supabase = createAuthClient(
  import.meta.env.VITE_SUPABASE_URL?.trim(),
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim(),
);
