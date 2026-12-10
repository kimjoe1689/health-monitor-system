interface SecretBindings {
  ASSETS?: Fetcher;
  BOOTSTRAP_ADMIN_USER?: string;
  BOOTSTRAP_ADMIN_PASSWORD?: string;
  TEST_MIGRATIONS?: Array<{ name: string; queries: string[] }>;
  TEST_ACCEPT_LANGUAGE?: Array<{ header: string; want: string }>;
  TEST_LOCALE_FILES?: Record<string, Record<string, string>>;
}

interface Env extends SecretBindings {}

declare namespace Cloudflare {
  interface Env extends SecretBindings {}
}
