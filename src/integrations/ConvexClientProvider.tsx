import { useConvexMutation } from "@convex-dev/react-query";
import { useMutation } from "@tanstack/react-query";
import { api } from "convex/_generated/api";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { getAuth } from "firebase/auth";
import posthog from "posthog-js";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { useAuthState } from "react-firebase-hooks/auth";
import {
  isPostHogLoaded,
  onPostHogIdentityReconciled,
  subscribePostHogLoaded,
} from "src/hooks/useCapture";
import { app } from "src/integrations/firebase";

type Props = {
  children?: ReactNode;
  client: ConvexReactClient;
};

const auth = getAuth(app);

export function useAuthFromFirebase() {
  const [user, loading] = useAuthState(auth);

  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      if (!user) return null;
      return await user.getIdToken(forceRefreshToken);
    },
    [user],
  );

  return useMemo(
    () => ({
      isLoading: loading,
      isAuthenticated: !!user,
      fetchAccessToken,
    }),
    [loading, user, fetchAccessToken],
  );
}

export function ConvexClientProvider({ children, client }: Props) {
  return (
    <ConvexProviderWithAuth client={client} useAuth={useAuthFromFirebase}>
      <CreateUserOnLoad>{children}</CreateUserOnLoad>
    </ConvexProviderWithAuth>
  );
}

function CreateUserOnLoad({ children }: { children: ReactNode }) {
  const [user, isAuthLoading] = useAuthState(auth);

  const { mutateAsync: createUser } = useMutation({
    mutationFn: useConvexMutation(api.user.mutations.createUser),
  });

  useEffect(() => {
    if (user) {
      createUser({});
    }
  }, [user, createUser]);

  // Sync PostHog identity with the Firebase auth state (an external system).
  // This sits above PostHogProvider in the tree, so use the posthog-js singleton
  // the provider initialises, once it is loaded (never when the token is
  // missing). PostHog keeps the identified user in storage across page loads,
  // so decide from its state: a session can end without a sign out on this
  // page. Captures wait for this, see onPostHogIdentityReconciled.
  const isPostHogReady = useSyncExternalStore(
    subscribePostHogLoaded,
    isPostHogLoaded,
    () => false,
  );
  const uid = user?.uid;
  // user is also null while firebase restores the session
  const signedOut = !isAuthLoading && !user;
  useEffect(() => {
    if (!isPostHogReady) return;
    if (uid) {
      if (posthog._isIdentified() && posthog.get_distinct_id() !== uid) {
        posthog.reset();
      }
      // the uid only, no email or name: never send PII to PostHog
      posthog.identify(uid);
    } else if (signedOut) {
      // Logged out: leave the identified session so the next user starts clean.
      if (posthog._isIdentified()) {
        posthog.reset();
      }
    } else {
      // the auth state is still loading
      return;
    }
    onPostHogIdentityReconciled();
  }, [uid, signedOut, isPostHogReady]);

  return children;
}
