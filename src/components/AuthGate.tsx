import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { FIREBASE_META } from '../lib/firebase';
import { submitAccessRequest } from '../lib/vismaService';

export function AuthGate({ children }: { children: React.ReactNode }) {
  const {
    user,
    status,
    accessRequest,
    authError,
    providerNotEnabled,
    signInWithCredentials,
    signIn,
    logout,
    refreshProfile,
  } = useAuth();

  const [loginName, setLoginName] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="w-7 h-7 border-[2.5px] border-slate-200 border-t-[#111827] rounded-full animate-spin" />
      </div>
    );
  }

  if (status === 'active_staff') {
    return <>{children}</>;
  }

  if (status === 'signed_out') {
    const handleCredentialsSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!loginName.trim() || !loginPassword) return;
      setSigningIn(true);
      try {
        await signInWithCredentials(loginName, loginPassword);
      } finally {
        setSigningIn(false);
      }
    };

    const firebaseAuthProvidersUrl = `https://console.firebase.google.com/project/${FIREBASE_META.projectId}/authentication/providers`;

    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-5">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
          <div className="mb-7">
            <h1 className="text-xl font-bold tracking-tight text-[#111827] leading-tight">
              JB Estates
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Property Management · Staff &amp; Partner Sign In
            </p>
          </div>

          {authError && (
            <div className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 space-y-1.5">
              <p className="font-medium">{authError}</p>
              {providerNotEnabled && (
                <a
                  href={firebaseAuthProvidersUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block font-semibold text-[#111827] underline"
                >
                  Open Firebase Authentication →
                </a>
              )}
            </div>
          )}

          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="visma-login-name"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Sign-in Name
              </label>
              <input
                id="visma-login-name"
                type="text"
                required
                autoComplete="username"
                placeholder="Type your sign-in name"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                className="w-full min-h-[46px] px-3.5 text-sm bg-white border border-slate-200 rounded-xl text-[#111827] placeholder:text-slate-400 focus:border-[#111827]"
              />
            </div>

            <div>
              <label
                htmlFor="visma-login-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="visma-login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="Type your password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full min-h-[46px] pl-3.5 pr-12 text-sm bg-white border border-slate-200 rounded-xl text-[#111827] placeholder:text-slate-400 focus:border-[#111827]"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-[#111827]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full min-h-[46px] text-sm font-semibold text-white bg-[#0E5A45] hover:bg-[#094434] disabled:opacity-60 rounded-xl"
            >
              {signingIn ? 'Signing in…' : 'Sign In'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="flex-1 h-px bg-slate-200" />
            <span className="text-xs font-medium text-slate-400">or</span>
            <div className="flex-1 h-px bg-slate-200" />
          </div>

          <button
            type="button"
            onClick={signIn}
            className="w-full min-h-[44px] text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl"
          >
            Sign In with Google
          </button>
        </div>
      </div>
    );
  }

  if (status === 'inactive_staff') {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-5">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-3 text-amber-700">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <h1 className="text-lg font-bold text-[#111827]">Access Paused</h1>
          </div>
          <p className="text-sm text-slate-600">
            Your login is paused right now. Please ask the admin to turn it back on.
          </p>
          <button
            type="button"
            onClick={logout}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-semibold text-[#111827] bg-white border border-slate-200 hover:bg-slate-50 rounded-xl"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitMessage(null);
    try {
      await submitAccessRequest(note || 'Staff access request');
      setSubmitMessage('Request sent to admin.');
      setNote('');
    } catch (err) {
      setSubmitMessage(err instanceof Error ? err.message : 'Could not send request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex items-center justify-center p-5">
      <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <span className="text-base font-bold text-[#111827]">JB Estates</span>
          <button
            type="button"
            onClick={logout}
            className="text-xs font-semibold text-slate-500 hover:text-[#111827]"
          >
            Sign Out
          </button>
        </div>

        <div>
          <h1 className="text-lg font-bold text-[#111827]">Approval Needed</h1>
          <p className="text-xs text-slate-500 mt-1">{user?.email}</p>
        </div>

        {accessRequest ? (
          <div className="p-3.5 rounded-xl border border-slate-200 flex items-center gap-3 text-sm font-medium text-[#111827]">
            {accessRequest.status === 'pending' ? (
              <Clock className="w-4 h-4 text-amber-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#0E5A45]" />
            )}
            <span>
              {accessRequest.status === 'pending'
                ? 'Waiting for admin approval'
                : accessRequest.status === 'declined'
                  ? 'Request declined'
                  : 'Approved'}
            </span>
          </div>
        ) : (
          <form onSubmit={handleRequestSubmit} className="space-y-3">
            <input
              type="text"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Your name or role (optional)"
              className="w-full min-h-[44px] px-3.5 text-sm bg-white border border-slate-200 rounded-xl"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] text-sm font-semibold text-white bg-[#0E5A45] hover:bg-[#094434] rounded-xl"
            >
              {submitting ? 'Sending…' : 'Ask Admin for Access'}
            </button>
          </form>
        )}

        {submitMessage && <p className="text-xs font-medium text-[#0E5A45]">{submitMessage}</p>}

        <button
          type="button"
          onClick={refreshProfile}
          className="w-full min-h-[44px] text-sm font-semibold text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl"
        >
          Check Again
        </button>
      </div>
    </div>
  );
}
