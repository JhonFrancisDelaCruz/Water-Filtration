import { supabase } from './supabase';
import { normalizeProfileInput } from './profileValidation';

async function requireCurrentUser(userId) {
  if (!supabase) throw new Error('Supabase is not configured for account profiles.');
  if (typeof userId !== 'string' || !userId) throw new Error('Sign in to manage your profile.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session?.user?.id !== userId) {
    throw new Error('The signed-in account changed. Reload your profile and try again.');
  }
}

export async function getOwnProfile(userId) {
  await requireCurrentUser(userId);
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data || { id: userId, full_name: '' };
}

export async function updateOwnProfile(userId, input) {
  await requireCurrentUser(userId);
  const profile = normalizeProfileInput(input);
  const { data, error } = await supabase
    .from('profiles')
    .upsert(
      { id: userId, full_name: profile.full_name },
      { onConflict: 'id' },
    )
    .select('id, full_name')
    .single();
  if (error) throw error;
  if (!data) throw new Error('The account profile could not be saved.');
  return data;
}
