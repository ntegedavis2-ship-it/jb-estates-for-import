import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signInWithNameAndPassword,
  signOutUser,
} from '../lib/firebase';
import {
  AccessRequest,
  ALL_ADMIN_PERMISSIONS,
  BLUEPRINT_LIMITS,
  BOOTSTRAP_ADMIN_EMAIL,
  clampStr,
  StaffInvite,
  StaffMember,
} from '../types/visma';

type AuthStatus = 'loading' | 'signed_out' | 'active_staff' | 'inactive_staff' | 'pending_access';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  status: AuthStatus;
  staffProfile: StaffMember | null;
  accessRequest: AccessRequest | null;
  authError: string | null;
  providerNotEnabled: boolean;
  signInWithCredentials: (nameOrEmail: string, password: string) => Promise<void>;
  signIn: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [staffProfile, setStaffProfile] = useState<StaffMember | null>(null);
  const [accessRequest, setAccessRequest] = useState<AccessRequest | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [providerNotEnabled, setProviderNotEnabled] = useState(false);
  const [listenerError, setListenerError] = useState<Error | null>(null);

  if (listenerError) {
    throw listenerError;
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setStaffProfile(null);
        setAccessRequest(null);
        setProfileLoading(false);
        setListenerError(null);
      }
    });
    return unsub;
  }, []);

  const bootstrapOrClaimStaff = async (firebaseUser: User): Promise<boolean> => {
    const email = (firebaseUser.email || '').toLowerCase();
    const uid = firebaseUser.uid;
    const displayName = clampStr(
      firebaseUser.displayName || email.split('@')[0] || 'Staff Member',
      BLUEPRINT_LIMITS.displayNameMax,
    );

    const staffRef = doc(db, 'staff', uid);

    // 1. Bootstrap primary admin if matching BOOTSTRAP_ADMIN_EMAIL
    if (email === BOOTSTRAP_ADMIN_EMAIL && firebaseUser.emailVerified) {
      try {
        await setDoc(staffRef, {
          uid,
          username: 'admin',
          email,
          displayName,
          role: 'admin',
          active: true,
          permissions: ALL_ADMIN_PERMISSIONS,
          propertyIds: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `staff/${uid}`);
      }
    }

    // 2. Check if admin pre-invited this verified Google email
    if (email && firebaseUser.emailVerified) {
      try {
        const inviteQ = query(
          collection(db, 'staffInvites'),
          where('email', '==', email),
          limit(5),
        );
        const inviteSnaps = await getDocs(inviteQ);
        const pendingInviteDoc = inviteSnaps.docs.find((d) => d.data().status === 'pending');
        if (pendingInviteDoc) {
          const inv = pendingInviteDoc.data() as StaffInvite;
          const batch = writeBatch(db);
          batch.set(staffRef, {
            uid,
            email,
            displayName: clampStr(inv.displayName || displayName, BLUEPRINT_LIMITS.displayNameMax),
            role: inv.role,
            active: true,
            permissions: inv.permissions,
            propertyIds: inv.role === 'admin' ? [] : Array.isArray(inv.propertyIds) ? inv.propertyIds.slice(0, 10) : [],
            inviteId: pendingInviteDoc.id,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'staffInvites', pendingInviteDoc.id), {
            status: 'accepted',
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          return true;
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'staffInvites');
      }
    }

    return false;
  };

  useEffect(() => {
    if (!authReady || !user) return;

    let cancelled = false;
    let triedBootstrap = false;
    setProfileLoading(true);
    setAuthError(null);
    setListenerError(null);

    const staffUnsub = onSnapshot(
      doc(db, 'staff', user.uid),
      (snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          setStaffProfile({ id: snap.id, ...(snap.data() as Omit<StaffMember, 'id'>) });
          setProfileLoading(false);
          return;
        }

        setStaffProfile(null);
        if (!triedBootstrap) {
          triedBootstrap = true;
          bootstrapOrClaimStaff(user)
            .then((created) => {
              if (!cancelled && !created) {
                setProfileLoading(false);
              }
            })
            .catch((err) => {
              if (!cancelled) {
                setAuthError(err instanceof Error ? err.message : 'Unable to verify staff profile.');
                setProfileLoading(false);
              }
            });
        } else {
          setProfileLoading(false);
        }
      },
      (error) => {
        if (cancelled || !auth.currentUser) return;
        try {
          handleFirestoreError(error, OperationType.GET, `staff/${user.uid}`);
        } catch (wrapped) {
          setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    return () => {
      cancelled = true;
      staffUnsub();
    };
  }, [authReady, user?.uid]);

  // Only watch accessRequests when a signed-in user does not yet have an approved staff profile
  useEffect(() => {
    if (!authReady || !user || profileLoading || staffProfile) {
      setAccessRequest(null);
      return;
    }

    let cancelled = false;
    const reqUnsub = onSnapshot(
      doc(db, 'accessRequests', user.uid),
      (snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          setAccessRequest({ id: snap.id, ...(snap.data() as Omit<AccessRequest, 'id'>) });
        } else {
          setAccessRequest(null);
        }
      },
      (error) => {
        if (cancelled || !auth.currentUser) return;
        try {
          handleFirestoreError(error, OperationType.GET, `accessRequests/${user.uid}`);
        } catch (wrapped) {
          setListenerError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    return () => {
      cancelled = true;
      reqUnsub();
    };
  }, [authReady, user?.uid, profileLoading, Boolean(staffProfile)]);

  const signInWithCredentials = async (nameOrEmail: string, password: string) => {
    setAuthError(null);
    setProviderNotEnabled(false);
    try {
      await signInWithNameAndPassword(nameOrEmail, password);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setProviderNotEnabled(true);
        setAuthError(
          'Name & Password sign-in needs Email/Password enabled once in Firebase Console Authentication.',
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setAuthError('Invalid sign-in name or password. Check the credentials assigned by your admin.');
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Too many attempts. Wait a minute and try again.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    }
  };

  const signIn = async () => {
    setAuthError(null);
    setProviderNotEnabled(false);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    }
  };

  const logout = async () => {
    await signOutUser();
  };

  const refreshProfile = async () => {
    if (!user) return;
    setProfileLoading(true);
    try {
      const existingSnap = await getDoc(doc(db, 'staff', user.uid));
      if (existingSnap.exists()) {
        setStaffProfile({
          id: existingSnap.id,
          ...(existingSnap.data() as Omit<StaffMember, 'id'>),
        });
        return;
      }
      await bootstrapOrClaimStaff(user);
    } finally {
      setProfileLoading(false);
    }
  };

  let status: AuthStatus = 'loading';
  if (!authReady || profileLoading) {
    status = 'loading';
  } else if (!user) {
    status = 'signed_out';
  } else if (staffProfile && staffProfile.active) {
    status = 'active_staff';
  } else if (staffProfile && !staffProfile.active) {
    status = 'inactive_staff';
  } else {
    status = 'pending_access';
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        status,
        staffProfile,
        accessRequest,
        authError,
        providerNotEnabled,
        signInWithCredentials,
        signIn,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
