/**
 * Load environment variables for scripts run outside Next.js.
 *
 * Next.js reads .env.local by itself, so the app and the API routes always
 * have DATABASE_URL. Command line tools do not: drizzle-kit and tsx use plain
 * dotenv, which looks for a file called ".env" and nothing else. So
 * `npm run db:push` reported no connection url while `npm run dev` worked,
 * which is a confusing way to find out.
 *
 * Loading .env.local first gives it priority, because dotenv does not
 * overwrite a variable that is already set. .env is then a fallback for anyone
 * who keeps their settings there instead.
 */
import { config } from 'dotenv';

config({ path: '.env.local' });
config({ path: '.env' });
