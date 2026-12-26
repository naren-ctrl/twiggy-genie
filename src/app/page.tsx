/**
 * The Genie page.
 *
 * A server component, so the signed-in user is resolved from the session
 * cookie before anything renders. The browser is never handed a page that
 * flashes a sign-in form at someone who is already signed in, and the profile
 * the chat relies on arrives with the HTML rather than after a round trip.
 */

import { AuthPanel } from '@/components/auth-panel';
import { GenieChat } from '@/components/genie-chat';
import { activeModelName } from '@/lib/agent/model';
import { currentUser, publicProfile } from '@/lib/session';
import { suggestionsFor } from '@/lib/suggestions';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await currentUser();

  if (!user) {
    return (
      <main className="min-h-screen">
        <AuthPanel />
      </main>
    );
  }

  const profile = publicProfile(user);

  // Resolved on the server so the opening panel arrives with the HTML. Fetching
  // it from the browser would show an empty page first and fill it a moment
  // later, which is the flicker that makes a page feel unfinished.
  const suggestions = await suggestionsFor({
    city: user.city,
    diet: user.diet,
    allergens: user.allergens,
    budgetPaise: user.budgetPaise,
  });

  return (
    <main className="min-h-screen">
      <GenieChat
        profile={{
          name: profile.name,
          city: profile.city,
          address: profile.address,
          diet: profile.diet,
          allergens: profile.allergens,
          budget: profile.budget,
        }}
        suggestions={suggestions}
        model={activeModelName()}
      />
    </main>
  );
}
