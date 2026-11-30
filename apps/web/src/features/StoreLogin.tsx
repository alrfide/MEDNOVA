import React, {useState} from 'react';
import {ArrowLeft, Loader2, Lock, User} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';

type Locale = 'ar' | 'en';
type Props = {
  locale: Locale;
  onBack: () => void;
  onSuccess: () => void;
};

const t = (locale: Locale, ar: string, en: string) => locale === 'en' ? en : ar;

export default function StoreLogin({locale, onBack, onSuccess}: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError(t(locale, 'أدخل اسم المستخدم وكلمة المرور.', 'Enter username and password.'));
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/auth/login', {method: 'POST', body: {username: username.trim(), password}});
      onSuccess();
    } catch (err: any) {
      const code = err?.code || err?.message || '';
      if (err?.status === 401) setError(t(locale, 'اسم المستخدم أو كلمة المرور غير صحيحة.', 'Invalid username or password.'));
      else if (err?.status === 429) setError(t(locale, 'محاولات كثيرة. حاول لاحقاً.', 'Too many attempts. Try later.'));
      else setError(t(locale, 'تعذر تسجيل الدخول. حاول مرة أخرى.', 'Could not sign in. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return <section className="ps-auth" aria-label={t(locale, 'تسجيل الدخول', 'Sign in')}>
    <button type="button" className="ps-back" onClick={onBack}>
      <ArrowLeft size={16}/> {t(locale, 'العودة', 'Back')}
    </button>
    <h1>{t(locale, 'تسجيل الدخول', 'Sign in')}</h1>
    <p className="ps-auth-sub">{t(locale, 'سجّل دخولك لحفظ سلتك وإتمام طلبك.', 'Sign in to save your cart and place your order.')}</p>
    <form className="ps-auth-form" onSubmit={submit}>
      <label>
        <span>{t(locale, 'اسم المستخدم', 'Username')}</span>
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
      </label>
      <label>
        <span>{t(locale, 'كلمة المرور', 'Password')}</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      {error && <p className="ps-status ps-status-warn" role="alert">{error}</p>}
      <button type="submit" className="ps-button" disabled={busy}>
        {busy ? <Loader2 size={16} className="ps-spin"/> : <User size={16}/>}
        {busy ? t(locale, 'جارٍ الدخول…', 'Signing in…') : t(locale, 'تسجيل الدخول', 'Sign in')}
      </button>
    </form>
    <p className="ps-auth-switch">
      {t(locale, 'ليس لديك حساب؟', "Don't have an account?")}{' '}
      <button type="button" className="ps-link" onClick={() => { window.history.pushState({}, '', '/store/register'); window.location.reload(); }}>
        {t(locale, 'إنشاء حساب', 'Create account')}
      </button>
    </p>
  </section>;
}