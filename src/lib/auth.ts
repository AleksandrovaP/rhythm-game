import { supabase } from "./supabase";

/**
 * Returns the current Supabase user or creates an anonymous session.
 * The resulting user.id is used as the stable identity for this browser.
 */
export async function getOrCreateAnonymousSession() {
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError) {
    throw sessionError;
  }

  if (session?.user) {
    return session.user;
  }

  const { data, error } = await supabase.auth.signInAnonymously();

  if (error) {
    throw error;
  }

  if (!data.user) {
    throw new Error("Supabase did not return an anonymous user.");
  }

  return data.user;
}
