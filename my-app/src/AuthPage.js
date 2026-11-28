import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, Eye, EyeOff,
  Key, Lock, Mail, RefreshCw, ShieldCheck, User,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { useApp } from './App';

export function validatePassword(password = '') {
  const minLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  return {
    minLength,
    hasUpper,
    hasLower,
    hasNumber,
    isValid: minLength && hasUpper && hasLower && hasNumber,
  };
}

export function PasswordRequirements({ password = '', showOnlyIfIncomplete = false }) {
  const { minLength, hasUpper, hasLower, hasNumber, isValid } = useMemo(
    () => validatePassword(password),
    [password],
  );

  if (showOnlyIfIncomplete && isValid) return null;

  const rules = [
    { label: 'At least 8 characters', met: minLength },
    { label: 'At least one uppercase letter (A-Z)', met: hasUpper },
    { label: 'At least one lowercase letter (a-z)', met: hasLower },
    { label: 'At least one number (0-9)', met: hasNumber },
  ];

  return (
    <div style={{
      background: 'rgba(255, 255, 255, 0.03)',
      border: '1px solid rgba(255, 255, 255, 0.06)',
      borderRadius: '8px',
      padding: '10px 12px',
      marginTop: '4px',
      display: 'grid',
      gap: '6px',
    }}>
      <div style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 500 }}>
        Password requirements:
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '4px' }}>
        {rules.map((rule) => (
          <div
            key={rule.label}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '11px',
              color: rule.met ? '#34d399' : '#6b7280',
              transition: 'color 0.15s ease',
            }}
          >
            <span style={{
              width: '14px',
              height: '14px',
              borderRadius: '50%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: rule.met ? 'rgba(52, 211, 153, 0.15)' : 'rgba(255, 255, 255, 0.06)',
              color: rule.met ? '#34d399' : '#6b7280',
              flexShrink: 0,
            }}>
              {rule.met ? <Check size={10} strokeWidth={3} /> : '•'}
            </span>
            <span>{rule.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AuthPage({ defaultSignup = false, initialMode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setToast, setName, setEmail: setAppEmail, setUser } = useApp() || {};

  // Determine current auth mode from prop, query, or path
  const computeMode = useCallback(() => {
    if (initialMode) return initialMode;
    const path = location.pathname;
    if (path === '/signup') return 'signup';
    if (path === '/verify-email') return 'verify';
    if (path === '/forgot-password') return 'forgot';
    if (path === '/reset-password') return 'reset';
    if (defaultSignup) return 'signup';
    return 'login';
  }, [initialMode, location.pathname, defaultSignup]);

  const [mode, setMode] = useState(computeMode);

  // Synchronize mode if the route changes
  useEffect(() => {
    setMode(computeMode());
  }, [computeMode]);

  // Form states
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(() => (
    location.state?.email || searchParams.get('email') || ''
  ));
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // OTP / Verification states
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const cooldownTimerRef = useRef(null);

  // Recovery / Reset states
  const [recoverySent, setRecoverySent] = useState(false);
  const [recoverySessionActive, setRecoverySessionActive] = useState(false);
  const [checkingRecovery, setCheckingRecovery] = useState(mode === 'reset');

  // Status & feedback
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');

  // Clear messages on mode switch
  const switchMode = (newMode, initialEmail = '') => {
    setError('');
    setInfoMessage('');
    setPassword('');
    setConfirmPassword('');
    setOtpCode('');
    if (initialEmail) setEmail(initialEmail);
    setMode(newMode);
    if (newMode === 'login') navigate('/login');
    else if (newMode === 'signup') navigate('/signup');
    else if (newMode === 'verify') navigate('/verify-email');
    else if (newMode === 'forgot') navigate('/forgot-password');
    else if (newMode === 'reset') navigate('/reset-password');
  };

  // Cooldown countdown management
  const startCooldown = (seconds = 60) => {
    setResendCooldown(seconds);
    if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    cooldownTimerRef.current = setInterval(() => {
      setResendCooldown((prev) => {
        if (prev <= 1) {
          clearInterval(cooldownTimerRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  useEffect(() => () => {
    if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
  }, []);

  // Monitor verification & recovery status via onAuthStateChange
  useEffect(() => {
    if (!supabase) return undefined;

    // Check existing session for reset-password
    if (mode === 'reset') {
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (session) {
          setRecoverySessionActive(true);
        }
        setCheckingRecovery(false);
      }).catch(() => {
        setCheckingRecovery(false);
      });
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecoverySessionActive(true);
        setCheckingRecovery(false);
      }
      if (event === 'SIGNED_IN' && session?.user) {
        if (session.user.email_confirmed_at && mode === 'verify') {
          if (setUser) setUser(session.user);
          if (setName) setName(session.user.user_metadata?.full_name || '');
          if (setAppEmail) setAppEmail(session.user.email || '');
          if (setToast) setToast('Email confirmed successfully! Welcome to Bill Snap.');
          navigate('/app', { replace: true });
        }
      }
    });

    return () => subscription?.unsubscribe();
  }, [mode, navigate, setName, setAppEmail, setToast, setUser]);

  // Handler: Sign In
  const handleSignIn = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured. Set REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY first.');
      return;
    }
    if (!email || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInError) {
        // Explicitly check for unconfirmed email
        const msg = signInError.message || '';
        if (msg.toLowerCase().includes('not confirmed') || msg.toLowerCase().includes('unconfirmed')) {
          setError('Your email address has not been verified yet. Please check your inbox or click below to enter your verification code.');
          setInfoMessage('unconfirmed_prompt');
          return;
        }
        throw signInError;
      }

      // Check if user object has email_confirmed_at
      const userObj = data.user;
      if (userObj && !userObj.email_confirmed_at && userObj.email) {
        setError('Please verify your email before accessing your account.');
        switchMode('verify', email.trim());
        return;
      }

      const displayName = userObj?.user_metadata?.full_name || '';
      if (setUser) setUser(userObj);
      if (setName && displayName) setName(displayName);
      if (setAppEmail) setAppEmail(userObj?.email || email.trim());
      if (setToast) setToast('Signed in successfully.');
      navigate('/app');
    } catch (err) {
      setError(err.message || 'Authentication failed. Please check your credentials and try again.');
    } finally {
      setLoading(false);
    }
  };

  // Handler: Sign Up
  const handleSignUp = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured. Set REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY first.');
      return;
    }
    if (!fullName.trim()) {
      setError('Please provide your full name.');
      return;
    }
    if (!email.trim()) {
      setError('Please provide a valid email address.');
      return;
    }

    const { isValid } = validatePassword(password);
    if (!isValid) {
      setError('Your password does not meet the minimum security requirements.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match. Please re-enter matching passwords.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { full_name: fullName.trim() },
          emailRedirectTo: `${window.location.origin}/app`,
        },
      });

      if (signUpError) throw signUpError;

      // When Supabase email confirmation is enabled, session is null
      if (data.user && !data.session) {
        // Check if account already exists with this email
        if (data.user.identities && data.user.identities.length === 0) {
          setError('An account with this email address already exists. Please sign in instead.');
          return;
        }
        // Redirect to email verification view
        startCooldown(60);
        switchMode('verify', email.trim());
        setInfoMessage('Verification email sent! Check your inbox or enter your 6-digit confirmation code below.');
        return;
      }

      // If session is already created (e.g. email confirmation disabled in Supabase)
      if (data.session) {
        if (setUser) setUser(data.user);
        if (setName) setName(fullName.trim());
        if (setAppEmail) setAppEmail(email.trim());
        if (setToast) setToast('Account created successfully! Welcome to Bill Snap.');
        navigate('/app');
      }
    } catch (err) {
      setError(err.message || 'Registration failed. Please check your details and try again.');
    } finally {
      setLoading(false);
    }
  };

  // Handler: Verify Email via 6-digit OTP
  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured.');
      return;
    }
    if (!email.trim()) {
      setError('Please provide the email address you registered with.');
      return;
    }
    if (!otpCode.trim() || otpCode.trim().length < 6) {
      setError('Please enter the full 6-digit verification code.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: otpCode.trim(),
        type: 'signup',
      });

      if (verifyError) {
        // Try 'email' type as alternative if signup OTP doesn't match project config
        const { data: altData, error: altError } = await supabase.auth.verifyOtp({
          email: email.trim(),
          token: otpCode.trim(),
          type: 'email',
        });
        if (altError) throw verifyError;
        if (setUser) setUser(altData.user);
        if (setName) setName(altData.user?.user_metadata?.full_name || '');
        if (setAppEmail) setAppEmail(altData.user?.email || email.trim());
        if (setToast) setToast('Email verified successfully! Welcome to Bill Snap.');
        navigate('/app');
        return;
      }

      if (setUser) setUser(data.user);
      if (setName) setName(data.user?.user_metadata?.full_name || '');
      if (setAppEmail) setAppEmail(data.user?.email || email.trim());
      if (setToast) setToast('Email verified successfully! Welcome to Bill Snap.');
      navigate('/app');
    } catch (err) {
      setError(err.message || 'Invalid or expired verification code. Please check your code or request a new one.');
    } finally {
      setLoading(false);
    }
  };

  // Handler: Resend Verification Email
  const handleResendVerification = async () => {
    if (resendCooldown > 0 || loading) return;
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter your email address to resend verification.');
      return;
    }

    setLoading(true);
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: {
          emailRedirectTo: `${window.location.origin}/app`,
        },
      });

      if (resendError) throw resendError;

      startCooldown(60);
      setInfoMessage('Verification email sent! Please check your inbox and spam folder.');
    } catch (err) {
      setError(err.message || 'Could not resend verification email. Please try again in a few moments.');
    } finally {
      setLoading(false);
    }
  };

  // Handler: Request Password Reset
  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter your registered email address.');
      return;
    }

    setLoading(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (resetError) throw resetError;

      setRecoverySent(true);
      startCooldown(60);
      setInfoMessage(`Password reset instructions sent to ${email.trim()}. Click the link in the email or enter your recovery code below.`);
    } catch (err) {
      setError(err.message || 'Unable to send password recovery instructions. Please verify your email address.');
    } finally {
      setLoading(false);
    }
  };

  // Handler: Verify Recovery OTP Code
  const handleVerifyRecoveryOtp = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured.');
      return;
    }
    if (!otpCode.trim() || otpCode.trim().length < 6) {
      setError('Please enter the 6-digit recovery code from your email.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: otpError } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: otpCode.trim(),
        type: 'recovery',
      });

      if (otpError) throw otpError;

      if (data.session) {
        setRecoverySessionActive(true);
        switchMode('reset');
        setInfoMessage('Recovery code verified. You may now enter your new password.');
      }
    } catch (err) {
      setError(err.message || 'Invalid or expired recovery code. Please check your code or request a new reset email.');
    } finally {
      setLoading(false);
    }
  };

  // Handler: Reset Password (save new password)
  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!supabase) {
      setError('Authentication is not configured.');
      return;
    }

    const { isValid } = validatePassword(password);
    if (!isValid) {
      setError('Your new password does not meet the minimum security requirements.');
      return;
    }

    if (password !== confirmPassword) {
      setError('New passwords do not match. Please verify both fields.');
      return;
    }

    setLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password,
      });

      if (updateError) throw updateError;

      // Sign out of recovery session so user logs in cleanly with new credentials
      await supabase.auth.signOut();
      if (setToast) setToast('Password updated successfully! Please sign in with your new password.');
      switchMode('login');
      setInfoMessage('Your password has been reset. Please sign in with your new password.');
    } catch (err) {
      setError(err.message || 'Failed to update your password. Your reset session may have expired.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container" style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px',
      background: 'radial-gradient(ellipse at 50% 20%, #1c202d 0%, #0d1017 100%)',
      color: '#ededed',
    }}>
      <div style={{
        width: '100%',
        maxWidth: '440px',
        background: '#151821',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        borderRadius: '16px',
        padding: '32px',
        boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
      }}>
        {/* Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <Link to="/" style={{ textDecoration: 'none', display: 'inline-block', marginBottom: '14px' }}>
            <span style={{ fontSize: '20px', fontWeight: 800, color: '#fff', letterSpacing: '-0.5px' }}>
              bill<span style={{ color: '#a78bfa' }}>snap</span>
            </span>
          </Link>
          <h1 style={{ fontSize: '22px', fontWeight: 700, margin: '0 0 6px', color: '#f3f4f6' }}>
            {mode === 'signup' && 'Create your account'}
            {mode === 'login' && 'Sign in to Bill Snap'}
            {mode === 'verify' && 'Verify your email'}
            {mode === 'forgot' && 'Reset your password'}
            {mode === 'reset' && 'Set a new password'}
          </h1>
          <p style={{ margin: 0, fontSize: '13px', color: '#9ca3af' }}>
            {mode === 'signup' && 'A clearer view of your spending starts here.'}
            {mode === 'login' && 'Welcome back. Your financial clarity awaits.'}
            {mode === 'verify' && 'We take account security and data privacy seriously.'}
            {mode === 'forgot' && 'Enter your email to receive recovery instructions.'}
            {mode === 'reset' && 'Choose a secure, strong password for your account.'}
          </p>
        </div>

        {/* Global Error Banner */}
        {error && (
          <div style={{
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: '8px',
            padding: '12px 14px',
            color: '#fca5a5',
            fontSize: '12px',
            marginBottom: '18px',
            lineHeight: 1.5,
          }}>
            {error}
            {infoMessage === 'unconfirmed_prompt' && (
              <div style={{ marginTop: '8px' }}>
                <button
                  type="button"
                  onClick={() => switchMode('verify', email)}
                  style={{
                    background: '#8b5cf6',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Enter verification code
                </button>
              </div>
            )}
          </div>
        )}

        {/* Success / Info Banner */}
        {infoMessage && infoMessage !== 'unconfirmed_prompt' && (
          <div style={{
            background: 'rgba(52, 211, 153, 0.1)',
            border: '1px solid rgba(52, 211, 153, 0.25)',
            borderRadius: '8px',
            padding: '12px 14px',
            color: '#6ee7b7',
            fontSize: '12px',
            marginBottom: '18px',
            lineHeight: 1.5,
          }}>
            {infoMessage}
          </div>
        )}

        {/* Supabase Missing Configuration Warning */}
        {!supabase && (
          <div style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
            borderRadius: '8px',
            padding: '12px 14px',
            color: '#fcd34d',
            fontSize: '12px',
            marginBottom: '18px',
            lineHeight: 1.5,
          }}>
            Authentication is not configured. Set REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY to enable authentication.
          </div>
        )}

        {/* ----------------- VIEW 1: SIGN IN ----------------- */}
        {mode === 'login' && (
          <form onSubmit={handleSignIn} style={{ display: 'grid', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                Email address
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    height: '42px',
                    padding: '0 12px 0 36px',
                    background: '#1a1e29',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <Mail size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '12px', color: '#9ca3af' }}>
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('forgot', email)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#a78bfa',
                    fontSize: '11px',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Forgot password?
                </button>
              </div>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    height: '42px',
                    padding: '0 36px 0 36px',
                    background: '#1a1e29',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <Lock size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '12px',
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#6b7280',
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              style={{
                width: '100%',
                height: '42px',
                marginTop: '6px',
                background: '#8b5cf6',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: loading ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                opacity: loading ? 0.7 : 1,
              }}
            >
              {loading ? 'Signing in…' : 'Sign in'}
              {!loading && <ArrowRight size={15} />}
            </button>
          </form>
        )}

        {/* ----------------- VIEW 2: SIGN UP ----------------- */}
        {mode === 'signup' && (
          <form onSubmit={handleSignUp} style={{ display: 'grid', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                Full name
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  placeholder="e.g. Smita Pandey"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    height: '42px',
                    padding: '0 12px 0 36px',
                    background: '#1a1e29',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <User size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                Email address
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    height: '42px',
                    padding: '0 12px 0 36px',
                    background: '#1a1e29',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <Mail size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    height: '42px',
                    padding: '0 36px 0 36px',
                    background: '#1a1e29',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <Lock size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '12px',
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#6b7280',
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <PasswordRequirements password={password} />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                Confirm password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  placeholder="••••••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    height: '42px',
                    padding: '0 36px 0 36px',
                    background: '#1a1e29',
                    border: confirmPassword && password !== confirmPassword
                      ? '1px solid #ef4444'
                      : '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <Lock size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
                <button
                  type="button"
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '12px',
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#6b7280',
                  }}
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {confirmPassword && password !== confirmPassword && (
                <div style={{ fontSize: '11px', color: '#f87171', marginTop: '4px' }}>
                  Passwords do not match.
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              style={{
                width: '100%',
                height: '42px',
                marginTop: '6px',
                background: '#8b5cf6',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: loading ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                opacity: loading ? 0.7 : 1,
              }}
            >
              {loading ? 'Creating account…' : 'Create account'}
              {!loading && <ArrowRight size={15} />}
            </button>
          </form>
        )}

        {/* ----------------- VIEW 3: VERIFY EMAIL ----------------- */}
        {mode === 'verify' && (
          <div style={{ display: 'grid', gap: '18px' }}>
            <div style={{
              background: 'rgba(167, 139, 250, 0.06)',
              border: '1px solid rgba(167, 139, 250, 0.16)',
              borderRadius: '10px',
              padding: '14px',
              textAlign: 'center',
            }}>
              <ShieldCheck size={28} style={{ color: '#a78bfa', margin: '0 auto 8px', display: 'block' }} />
              <div style={{ fontSize: '13px', color: '#e0e7ff', fontWeight: 600, marginBottom: '4px' }}>
                Verification sent to
              </div>
              <div style={{ fontSize: '13px', color: '#a78bfa', wordBreak: 'break-all', fontWeight: 500 }}>
                {email || 'your registered email'}
              </div>
              <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '8px', lineHeight: 1.5 }}>
                Click the confirmation link in the email, or enter the 6-digit verification code below.
              </div>
            </div>

            <form onSubmit={handleVerifyOtp} style={{ display: 'grid', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                  6-digit verification code
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    placeholder="123456"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\s+/g, ''))}
                    required
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      height: '44px',
                      padding: '0 12px 0 36px',
                      background: '#1a1e29',
                      border: '1px solid rgba(167, 139, 250, 0.3)',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '16px',
                      letterSpacing: '4px',
                      fontWeight: 600,
                    }}
                  />
                  <Key size={16} style={{ position: 'absolute', left: '11px', top: '14px', color: '#a78bfa' }} />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || otpCode.trim().length < 6}
                style={{
                  width: '100%',
                  height: '42px',
                  background: '#8b5cf6',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: (loading || otpCode.trim().length < 6) ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  opacity: (loading || otpCode.trim().length < 6) ? 0.6 : 1,
                }}
              >
                {loading ? 'Verifying code…' : 'Verify & Continue'}
                {!loading && <CheckCircle2 size={15} />}
              </button>
            </form>

            {/* Resend actions */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: '12px',
              borderTop: '1px solid rgba(255, 255, 255, 0.06)',
              fontSize: '12px',
            }}>
              <span style={{ color: '#9ca3af' }}>Didn't receive code?</span>
              <button
                type="button"
                disabled={resendCooldown > 0 || loading}
                onClick={handleResendVerification}
                style={{
                  background: 'none',
                  border: 'none',
                  color: resendCooldown > 0 ? '#6b7280' : '#a78bfa',
                  fontWeight: 600,
                  cursor: resendCooldown > 0 ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: 0,
                }}
              >
                <RefreshCw size={12} className={loading ? 'rotate-icon' : ''} />
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend verification'}
              </button>
            </div>
          </div>
        )}

        {/* ----------------- VIEW 4: FORGOT PASSWORD ----------------- */}
        {mode === 'forgot' && (
          <div style={{ display: 'grid', gap: '16px' }}>
            {!recoverySent ? (
              <form onSubmit={handleForgotPassword} style={{ display: 'grid', gap: '16px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                    Registered email address
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="email"
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        height: '42px',
                        padding: '0 12px 0 36px',
                        background: '#1a1e29',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                        borderRadius: '8px',
                        color: '#fff',
                        fontSize: '13px',
                      }}
                    />
                    <Mail size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  style={{
                    width: '100%',
                    height: '42px',
                    background: '#8b5cf6',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: loading ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    opacity: loading ? 0.7 : 1,
                  }}
                >
                  {loading ? 'Sending instructions…' : 'Send recovery email'}
                  {!loading && <ArrowRight size={15} />}
                </button>
              </form>
            ) : (
              <div style={{ display: 'grid', gap: '16px' }}>
                <form onSubmit={handleVerifyRecoveryOtp} style={{ display: 'grid', gap: '14px' }}>
                  <div style={{
                    background: 'rgba(167, 139, 250, 0.06)',
                    border: '1px solid rgba(167, 139, 250, 0.16)',
                    borderRadius: '8px',
                    padding: '12px',
                    fontSize: '12px',
                    color: '#d1d5db',
                    lineHeight: 1.5,
                  }}>
                    Click the recovery link in the email, or enter the 6-digit recovery code from your email below:
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                      6-digit recovery code
                    </label>
                    <div style={{ position: 'relative' }}>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        placeholder="123456"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\s+/g, ''))}
                        required
                        style={{
                          width: '100%',
                          boxSizing: 'border-box',
                          height: '44px',
                          padding: '0 12px 0 36px',
                          background: '#1a1e29',
                          border: '1px solid rgba(167, 139, 250, 0.3)',
                          borderRadius: '8px',
                          color: '#fff',
                          fontSize: '16px',
                          letterSpacing: '4px',
                          fontWeight: 600,
                        }}
                      />
                      <Key size={16} style={{ position: 'absolute', left: '11px', top: '14px', color: '#a78bfa' }} />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading || otpCode.trim().length < 6}
                    style={{
                      width: '100%',
                      height: '42px',
                      background: '#8b5cf6',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: (loading || otpCode.trim().length < 6) ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      opacity: (loading || otpCode.trim().length < 6) ? 0.6 : 1,
                    }}
                  >
                    {loading ? 'Verifying code…' : 'Verify & Set new password'}
                    {!loading && <ArrowRight size={15} />}
                  </button>
                </form>

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: '10px',
                  borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                  fontSize: '12px',
                }}>
                  <span style={{ color: '#9ca3af' }}>Didn't receive email?</span>
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || loading}
                    onClick={handleForgotPassword}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: resendCooldown > 0 ? '#6b7280' : '#a78bfa',
                      fontWeight: 600,
                      cursor: resendCooldown > 0 ? 'not-allowed' : 'pointer',
                      padding: 0,
                    }}
                  >
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend recovery email'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ----------------- VIEW 5: RESET PASSWORD ----------------- */}
        {mode === 'reset' && (
          <div style={{ display: 'grid', gap: '16px' }}>
            {checkingRecovery ? (
              <div style={{ textAlign: 'center', padding: '24px 0', color: '#9ca3af', fontSize: '13px' }}>
                Verifying recovery session…
              </div>
            ) : !recoverySessionActive ? (
              <div style={{ display: 'grid', gap: '16px' }}>
                <div style={{
                  background: 'rgba(239, 68, 68, 0.1)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: '8px',
                  padding: '14px',
                  color: '#fca5a5',
                  fontSize: '12px',
                  lineHeight: 1.5,
                }}>
                  No active password reset session was found. Password reset links expire quickly for security.
                </div>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  style={{
                    width: '100%',
                    height: '42px',
                    background: '#8b5cf6',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Request a new reset link
                </button>
              </div>
            ) : (
              <form onSubmit={handleResetPassword} style={{ display: 'grid', gap: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                    New password
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      placeholder="••••••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        height: '42px',
                        padding: '0 36px 0 36px',
                        background: '#1a1e29',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                        borderRadius: '8px',
                        color: '#fff',
                        fontSize: '13px',
                      }}
                    />
                    <Lock size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(!showPassword)}
                      style={{
                        position: 'absolute',
                        right: '10px',
                        top: '12px',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        color: '#6b7280',
                      }}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <PasswordRequirements password={password} />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '6px' }}>
                    Confirm new password
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      placeholder="••••••••••••"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        height: '42px',
                        padding: '0 36px 0 36px',
                        background: '#1a1e29',
                        border: confirmPassword && password !== confirmPassword
                          ? '1px solid #ef4444'
                          : '1px solid rgba(255, 255, 255, 0.12)',
                        borderRadius: '8px',
                        color: '#fff',
                        fontSize: '13px',
                      }}
                    />
                    <Lock size={16} style={{ position: 'absolute', left: '11px', top: '13px', color: '#6b7280' }} />
                    <button
                      type="button"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      style={{
                        position: 'absolute',
                        right: '10px',
                        top: '12px',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        color: '#6b7280',
                      }}
                    >
                      {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {confirmPassword && password !== confirmPassword && (
                    <div style={{ fontSize: '11px', color: '#f87171', marginTop: '4px' }}>
                      Passwords do not match.
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  style={{
                    width: '100%',
                    height: '42px',
                    marginTop: '6px',
                    background: '#8b5cf6',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: loading ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    opacity: loading ? 0.7 : 1,
                  }}
                >
                  {loading ? 'Saving new password…' : 'Save & Sign in'}
                  {!loading && <ArrowRight size={15} />}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Bottom Mode Switch Links */}
        <div style={{
          marginTop: '24px',
          paddingTop: '18px',
          borderTop: '1px solid rgba(255, 255, 255, 0.06)',
          textAlign: 'center',
          fontSize: '12px',
          color: '#9ca3af',
        }}>
          {mode === 'login' && (
            <span>
              Don't have an account?{' '}
              <button
                type="button"
                onClick={() => switchMode('signup')}
                style={{ background: 'none', border: 'none', color: '#a78bfa', fontWeight: 600, cursor: 'pointer', padding: 0 }}
              >
                Create one
              </button>
            </span>
          )}

          {mode === 'signup' && (
            <span>
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => switchMode('login')}
                style={{ background: 'none', border: 'none', color: '#a78bfa', fontWeight: 600, cursor: 'pointer', padding: 0 }}
              >
                Sign in
              </button>
            </span>
          )}

          {(mode === 'verify' || mode === 'forgot' || mode === 'reset') && (
            <button
              type="button"
              onClick={() => switchMode('login')}
              style={{
                background: 'none',
                border: 'none',
                color: '#a78bfa',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: 0,
              }}
            >
              <ArrowLeft size={13} /> Back to Sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
