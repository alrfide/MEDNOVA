import React, {useState} from 'react';
import {ArrowLeft, Loader2, Lock, UserPlus} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';

type Locale = 'ar' | 'en';
type Props = {
  locale: Locale;
  onBack: () => void;
  onSuccess: () => void;
};

const t = (locale: Locale, ar: string, en: string) => locale === 'en' ? en : ar;

export default function StoreRegister({locale, onBack, onSuccess}: Props) {
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!username.trim() || !fullName.trim() || !password) {
      setError(t(locale, 'أكمل الحقول المطلوبة.', 'Complete the required fields.'));
      return;
    }
    if (password !== confirm) {
      setError(t(locale, 'كلمتا المرور غير متطابقتين.', 'Passwords do not match.'));
      return;
    }
    if (password.length < 12) {
      setError(t(locale, 'كلمة المرور يجب أن تكون 12 حرفاً على الأقل.', 'Password must be at least 12 characters.'));
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/auth/register', {method: 'POST', body: {
        username: username.trim(),
        password,
        full_name: fullName.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
      }});
      onSuccess();
    } catch (err: any) {
      if (err?.status === 409) setError(t(locale, 'اسم المستخدم أو البريد أو الهاتف مستخدم مسبقاً.', 'Username, email or phone already exists.'));
      else if (err?.status === 400) setError(t(locale, 'بيانات غير صالحة. تحقق من الحقول.', 'Invalid data. Check the fields.'));
      else if (err?.status === 429) setError(t(locale, 'محاولات كثيرة. حاول لاحقاً.', 'Too many attempts. Try later.'));
      else setError(t(locale, 'تعذر إنشاء الحساب. حاول مرة أخرى.', 'Could not create account. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return <section className="ps-auth" aria-label={t(locale, 'إنشاء حساب', 'Create account')}>
    <button type="button" className="ps-back" onClick={onBack}>
      <ArrowLeft size={16}/> {t(locale, 'العودة', 'Back')}
    </button>
    <h1>{t(locale, 'إنشاء حساب مشترٍ', 'Create buyer account')}</h1>
    <p className="ps-auth-sub">{t(locale, 'أنشئ حساباً لحفظ سلتك وطلباتك وعناوينك.', 'Create an account to save your cart, orders and addresses.')}</p>
    <form className="ps-auth-form" onSubmit={submit}>
      <label>
        <span>{t(locale, 'اسم المستخدم *', 'Username *')}</span>
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
      </label>
      <label>
        <span>{t(locale, 'الاسم الكامل *', 'Full name *')}</span>
        <input value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" required />
      </label>
      <label>
        <span>{t(locale, 'البريد الإلكتروني', 'Email')}</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </label>
      <label>
        <span>{t(locale, 'الهاتف', 'Phone')}</span>
        <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
      </label>
      <label>
        <span>{t(locale, 'كلمة المرور *', 'Password *')}</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
        <small>{t(locale, '12 حرفاً على الأقل، أحرف كبيرة وصغيرة، رقم ورمز.', 'At least 12 chars, upper/lower, number and symbol.')}</small>
      </label>
      <label>
        <span>{t(locale, 'تأكيد كلمة المرور *', 'Confirm password *')}</span>
        <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
      </label>
      {error && <p className="ps-status ps-status-warn" role="alert">{error}</p>}
      <button type="submit" className="ps-button" disabled={busy}>
        {busy ? <Loader2 size={16} className="ps-spin"/> : <UserPlus size={16}/>}
        {busy ? t(locale, 'جارٍ الإنشاء…', 'Creating…') : t(locale, 'إنشاء حساب', 'Create account')}
      </button>
    </form>
    <p className="ps-auth-switch">
      {t(locale, 'لديك حساب؟', 'Already have an account?')}{' '}
      <button type="button" className="ps-link" onClick={() => { window.history.pushState({}, '', '/store/login'); window.location.reload(); }}>
        {t(locale, 'تسجيل الدخول', 'Sign in')}
      </button>
    </p>
  </section>;
}