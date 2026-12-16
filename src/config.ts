import { z } from 'zod';

export interface Config {
  host: '127.0.0.1';
  port: number;
  dataDir: string;
  publishToken: string;
  ageSecret: string;
  publicBaseUrl: string;
  releaseSha: string | null;
  contactEmail: string | null;
}

const secret = (name: string) =>
  z.string({ error: `${name} must be at least 32 characters` }).min(32, `${name} must be at least 32 characters`);

const portSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(65535));

// A value copied unedited from deploy/runtime.env.example passes the length check, so it is
// rejected by its prefix.
function notPlaceholder(name: string, value: string): string {
  if (value.startsWith('REPLACE_WITH')) throw new Error(`${name} is still the template placeholder`);
  return value;
}

function parse<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(message);
  return r.data;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = parse(portSchema, env.PORT ?? '8789', 'PORT must be an integer 1..65535');
  const publishToken = notPlaceholder(
    'PUBLISH_TOKEN',
    parse(secret('PUBLISH_TOKEN'), env.PUBLISH_TOKEN, 'PUBLISH_TOKEN must be at least 32 characters'),
  );
  const ageSecret = notPlaceholder(
    'AGE_SECRET',
    parse(secret('AGE_SECRET'), env.AGE_SECRET, 'AGE_SECRET must be at least 32 characters'),
  );
  const dataDir = parse(z.string().min(1), env.DATA_DIR, 'DATA_DIR is required');
  const publicBaseUrl = parse(z.url(), env.PUBLIC_BASE_URL, 'PUBLIC_BASE_URL must be a URL');
  const sha = env.RELEASE_SHA;
  // Optional: an empty value from an env file means no contact line on /about.
  const email = env.CONTACT_EMAIL;
  const contactEmail =
    email === undefined || email === '' ? null : parse(z.email(), email, 'CONTACT_EMAIL must be an email');
  return {
    host: '127.0.0.1',
    port,
    dataDir,
    publishToken,
    ageSecret,
    publicBaseUrl,
    releaseSha: sha !== undefined && /^[0-9a-f]{40}$/.test(sha) ? sha : null,
    contactEmail,
  };
}
