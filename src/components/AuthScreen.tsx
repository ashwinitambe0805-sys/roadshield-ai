import { useState, type FormEvent } from 'react';
import { Shield, Lock, Mail, User as UserIcon, AlertCircle } from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import type { AuthUser } from '../types.ts';
import { SAMPLE_SCENES } from '../lib/samples.ts';

interface AuthScreenProps {
  needsBootstrap: boolean;
  envAdminConfigured: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ needsBootstrap, envAdminConfigured, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'bootstrap' | 'login' | 'register'>(
    needsBootstrap ? 'bootstrap' : 'login',
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const heroImage = SAMPLE_SCENES[1];

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint =
        mode === 'bootstrap'
          ? '/api/auth/bootstrap'
          : mode === 'register'
            ? '/api/auth/register'
            : '/api/auth/login';
      const payload = mode === 'login' ? { email, password } : { name, email, password };
      const data = await api.post<{ token: string; user: AuthUser }>(endpoint, payload);
      setAuthToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#070E1A] text-slate-100 grid lg:grid-cols-12">
      {/* Left editorial visual panel */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between overflow-hidden border-r border-[#1E2D4A]">
        <img
          src={heroImage.url}
          alt="Urban road intersection under traffic safety monitoring"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#070E1A] via-[#070E1A]/75 to-[#070E1A]/50" />

        <div className="relative z-10 p-10">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <Shield className="w-5 h-5 text-blue-400" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-white">RoadShield AI</span>
          </div>
        </div>

        <div className="relative z-10 p-10 max-w-xl">
          <h1 className="font-display text-4xl font-bold tracking-tight text-white leading-[1.12] mb-4">
            Intelligent road safety monitoring and risk analysis.
          </h1>
          <p className="text-base text-slate-300 leading-relaxed mb-8">
            Detect pedestrians, two-wheelers, vehicles, helmet compliance, and road surface hazards across live cameras and uploaded footage with persistent object tracking and human-reviewed incident records.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400 font-mono">
            <span>Object detection &amp; tracking</span>
            <span aria-hidden="true">·</span>
            <span>Probabilistic TTC risk</span>
            <span aria-hidden="true">·</span>
            <span>SQLite incident storage</span>
          </div>
        </div>
      </div>

      {/* Right auth form */}
      <div className="lg:col-span-5 flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-14 bg-[#070E1A]">
        <div className="w-full max-w-md mx-auto">
          <div className="flex items-center gap-2.5 mb-8 lg:hidden">
            <Shield className="w-6 h-6 text-blue-400" />
            <span className="font-display text-xl font-bold tracking-tight text-white">RoadShield AI</span>
          </div>

          <div className="mb-8">
            <h2 className="font-display text-2xl font-bold text-white tracking-tight">
              {mode === 'bootstrap'
                ? 'Initial administrator setup'
                : mode === 'register'
                  ? 'Create viewer account'
                  : 'Sign in to RoadShield AI'}
            </h2>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              {mode === 'bootstrap'
                ? 'Claim the primary administrator account for this workspace. Passwords are hashed with scrypt and stored securely in SQLite.'
                : mode === 'register'
                  ? 'Self-registered accounts receive viewer access. An administrator can assign operator permissions later.'
                  : envAdminConfigured
                    ? 'Enter your operator credentials or configured administrator passcode to access monitoring controls.'
                    : 'Enter your account credentials to access live feeds, incident logs, and safety reports.'}
            </p>
          </div>

          {!needsBootstrap && (
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0D1729] border border-[#1E2D4A] mb-6">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(null); }}
                className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setError(null); }}
                className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Create account
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== 'login' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Full name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Dr. Ananya Rao"
                    className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[#0D1729] border border-[#1E2D4A] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="safety.lead@citytraffic.gov"
                  className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[#0D1729] border border-[#1E2D4A] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'login' ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter password' : 'Minimum 8 characters'}
                  className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-[#0D1729] border border-[#1E2D4A] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/50 border border-red-800/60 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 disabled:cursor-not-allowed text-sm font-semibold text-white transition-colors"
            >
              {submitting
                ? 'Authenticating...'
                : mode === 'bootstrap'
                  ? 'Create administrator account'
                  : mode === 'register'
                    ? 'Register & continue'
                    : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-xs text-slate-500 leading-relaxed">
            Session tokens are kept strictly in browser memory and validated against the backend database on every protected API request.
          </p>
        </div>
      </div>
    </div>
  );
}
