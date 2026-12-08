import "server-only";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  supabaseServiceKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  /** Comma-separated list of emails allowed to sign in (John, plus Manoj for testing). */
  allowedEmails: () =>
    required("ALLOWED_EMAILS")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  /** Shared secret for the JohnsAI API used by n8n and scripts. */
  apiKey: () => process.env.JOHNSAI_API_KEY ?? "",
};
