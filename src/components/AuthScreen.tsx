import React, { useEffect, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Phone,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { auth, createGoogleProviderForEmail } from '../firebase';
import { formatCPF, formatPhone } from '../data/seedData';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PHONE_DIGITS,
  FinanceSettings,
  LEGACY_REMOVED_ADMIN_EMAILS,
  UserRole,
} from '../types';
import {
  ensureBootstrapAdminAccount,
  ensurePromotedAdminSession,
  ensureVerifiedStaffSession,
  fetchUserPrivateInfoForLogin,
  lookupCustomerByEmail,
  lookupCustomerByPhone,
  normalizePhoneDigits,
  promoteDesignatedPhoneAdminIfNeeded,
  registerDirectCustomerAccount,
  verifyUserAccessPassword,
} from '../services/firestoreService';
import {
  AddressInputWithGps,
  hasRequiredAddressParts,
} from './AddressInputWithGps';

interface AuthScreenProps {
  onEnterSession: (
    uid: string,
    desiredScreen?: UserRole,
    options?: { manualVerified?: boolean }
  ) => void;
  initialMode?: 'existing' | 'new';
  checkoutNotice?: string | null;
  onBackToMenu?: () => void;
  financeSettings?: FinanceSettings;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onEnterSession,
  initialMode = 'existing',
  checkoutNotice = null,
  onBackToMenu,
  financeSettings,
}) => {
  const [mode, setMode] = useState<'existing' | 'new'>(initialMode);
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  const [loginPhone, setLoginPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [pendingManualAuth, setPendingManualAuth] = useState<{
    uid: string;
    phone: string;
    email: string;
    displayName: string;
    role: 'admin' | 'motoboy' | 'balcao';
    hasManualPassword: boolean;
  } | null>(null);
  const [manualPassword, setManualPassword] = useState('');
  const [showManualPassword, setShowManualPassword] = useState(false);

  const handleVerifiedRoleGoogleSignIn = async (
    expectedEmail?: string,
    expectedRole?: 'admin' | 'motoboy' | 'balcao'
  ) => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const provider = createGoogleProviderForEmail(expectedEmail);
      const result = await signInWithPopup(auth, provider);
      const user = result.user;
      const verifiedEmail = (user.email || '').trim().toLowerCase();

      if ((LEGACY_REMOVED_ADMIN_EMAILS as readonly string[]).includes(verifiedEmail)) {
        await signOut(auth);
        setError('Este acesso foi desativado.');
        return;
      }

      if (!user.emailVerified || !verifiedEmail) {
        await signOut(auth);
        setError('Conta Google não verificada ou não autorizada.');
        return;
      }

      if (verifiedEmail === BOOTSTRAP_ADMIN_EMAIL) {
        await ensureBootstrapAdminAccount({
          uid: user.uid,
          email: user.email || BOOTSTRAP_ADMIN_EMAIL,
          emailVerified: user.emailVerified,
          displayName: user.displayName,
        });
        onEnterSession(user.uid, 'admin');
        return;
      }

      if (expectedEmail && verifiedEmail !== expectedEmail.trim().toLowerCase()) {
        await signOut(auth);
        setError('Selecione a conta Google vinculada a este usuário para confirmar o acesso.');
        return;
      }

      const verifiedProfile = await lookupCustomerByEmail(verifiedEmail);
      if (
        !verifiedProfile ||
        (verifiedProfile.role !== 'admin' &&
          verifiedProfile.role !== 'motoboy' &&
          verifiedProfile.role !== 'balcao')
      ) {
        await signOut(auth);
        setError('Conta não autorizada para acesso de equipe.');
        return;
      }

      if (expectedRole === 'admin' && verifiedProfile.role !== 'admin') {
        await signOut(auth);
        setError('Conta não autorizada para acesso administrativo.');
        return;
      }

      if (verifiedProfile.role === 'admin') {
        await ensurePromotedAdminSession({
          authUid: user.uid,
          targetUid: verifiedProfile.uid,
          email: verifiedEmail,
        });
        onEnterSession(verifiedProfile.uid, 'admin');
        return;
      }

      await ensureVerifiedStaffSession({
        authUid: user.uid,
        targetUid: verifiedProfile.uid,
        email: verifiedEmail,
        role: verifiedProfile.role,
      });
      onEnterSession(verifiedProfile.uid, verifiedProfile.role);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao validar acesso.';
      setError(
        msg.includes('popup-closed')
          ? 'Janela de verificação fechada antes de concluir.'
          : msg
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePhoneFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const digits = normalizePhoneDigits(loginPhone);
    if (digits.length < 10) {
      setError('Informe um número de celular válido com DDD (ex: (48) 99999-9999).');
      return;
    }

    const formattedPhone = formatPhone(digits);
    const isDesignatedAdminPhone = digits === BOOTSTRAP_ADMIN_PHONE_DIGITS;
    setLoading(true);
    try {
      const existing = await lookupCustomerByPhone(digits);
      if (existing) {
        if (
          isDesignatedAdminPhone ||
          existing.role === 'admin' ||
          existing.role === 'motoboy' ||
          existing.role === 'balcao'
        ) {
          const pInfo = await fetchUserPrivateInfoForLogin(existing.uid);
          const resolvedEmail =
            (pInfo?.email || '').trim().toLowerCase() ||
            (isDesignatedAdminPhone ? BOOTSTRAP_ADMIN_EMAIL : '');
          setManualPassword('');
          setShowManualPassword(false);
          setPendingManualAuth({
            uid: existing.uid,
            phone: pInfo?.phone || formattedPhone,
            email: resolvedEmail,
            displayName: pInfo?.fullName || existing.displayName || formattedPhone,
            role: isDesignatedAdminPhone
              ? 'admin'
              : (existing.role as 'admin' | 'motoboy' | 'balcao'),
            hasManualPassword: Boolean(pInfo?.accessPasswordHash),
          });
          return;
        }
        onEnterSession(existing.uid, 'cliente');
        return;
      }

      if (isDesignatedAdminPhone) {
        const bootstrapProfile = await lookupCustomerByEmail(BOOTSTRAP_ADMIN_EMAIL);
        const bootstrapInfo = bootstrapProfile
          ? await fetchUserPrivateInfoForLogin(bootstrapProfile.uid)
          : null;
        setManualPassword('');
        setShowManualPassword(false);
        setPendingManualAuth({
          uid: bootstrapProfile?.uid || '',
          phone: formattedPhone,
          email: BOOTSTRAP_ADMIN_EMAIL,
          displayName:
            bootstrapInfo?.fullName ||
            bootstrapProfile?.displayName ||
            'Administrador Principal',
          role: 'admin',
          hasManualPassword: Boolean(bootstrapInfo?.accessPasswordHash),
        });
        return;
      }

      setFullName('');
      setPhone(formattedPhone);
      setMode('new');
      setInfoMsg(
        `Celular ${formattedPhone} ainda não cadastrado. Complete seus dados abaixo para concluir o cadastro.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao entrar com número de celular.');
    } finally {
      setLoading(false);
    }
  };

  const handleManualPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingManualAuth) return;
    setError(null);
    setInfoMsg(null);

    if (!manualPassword.trim()) {
      setError('Digite sua senha de acesso manual para continuar.');
      return;
    }

    setLoading(true);
    try {
      const pInfo = await fetchUserPrivateInfoForLogin(pendingManualAuth.uid);
      const isValid = await verifyUserAccessPassword(manualPassword, pInfo);
      if (!isValid) {
        setError(
          'Senha manual incorreta. Caso tenha esquecido, peça ao Administrador para redefinir em Contas e Cargos > Editar.'
        );
        return;
      }
      if (pendingManualAuth.role === 'admin') {
        await promoteDesignatedPhoneAdminIfNeeded(pendingManualAuth.uid);
      }
      onEnterSession(pendingManualAuth.uid, pendingManualAuth.role, {
        manualVerified: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao verificar senha manual.');
    } finally {
      setLoading(false);
    }
  };

  const handleNewCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const cleanCpf = cpf.replace(/\D/g, '');
    const cleanPhone = normalizePhoneDigits(phone);

    if (fullName.trim().split(/\s+/).length < 2) {
      setError('Informe seu Nome e Sobrenome completos.');
      return;
    }
    if (cleanCpf.length !== 11) {
      setError('Informe um CPF válido com 11 dígitos.');
      return;
    }
    if (cleanPhone.length < 10) {
      setError('Informe um número de celular válido com DDD.');
      return;
    }
    const addrCheck = hasRequiredAddressParts(address);
    if (!addrCheck.valid) {
      setError(
        `Preencha os campos obrigatórios do endereço: ${addrCheck.missing.join(', ')}.`
      );
      return;
    }

    setLoading(true);
    try {
      const custId = await registerDirectCustomerAccount({
        fullName: fullName.trim(),
        cpf: formatCPF(cleanCpf),
        phone: formatPhone(cleanPhone),
        address: address.trim(),
      });
      onEnterSession(custId, 'cliente');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao salvar cadastro.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4 sm:p-6 lg:p-10">
      <div className="w-full max-w-5xl bg-white rounded-3xl overflow-hidden shadow-xl border border-slate-200 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Brand Panel using Image 1 Logo & Royal Blue Colors */}
        <div className="lg:col-span-5 halftone-blue text-white p-8 sm:p-10 flex flex-col items-center justify-center text-center relative overflow-hidden">
          <img
            src={`${import.meta.env.BASE_URL}assets/aistudio/image_ba63f9f6.png`}
            alt="Logo Rafinha Lanches"
            referrerPolicy="no-referrer"
            className="w-36 h-36 sm:w-44 sm:h-44 rounded-3xl object-cover shadow-xl ring-4 ring-white/20 bg-[#23388F] mb-6"
          />
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Rafinha Lanches
          </h1>
          <p className="text-sm sm:text-base text-blue-100 mt-2">
            Xis Prensados, Hambúrgueres, Porções & Delivery
          </p>
        </div>

        {/* Right Auth/Onboarding Panel */}
        <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
          {onBackToMenu && (
            <div className="mb-4">
              <button
                type="button"
                onClick={onBackToMenu}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#23388F] hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar para o Cardápio
              </button>
            </div>
          )}

          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-2 p-1.5 bg-slate-100 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('existing');
                setError(null);
              }}
              className={`py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                mode === 'existing'
                  ? 'bg-white text-[#23388F] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Phone className="w-4 h-4 shrink-0" />
              Possuo Cadastro
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new');
                setPendingManualAuth(null);
                setManualPassword('');
                setError(null);
              }}
              className={`py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                mode === 'new'
                  ? 'bg-white text-[#E11D23] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              Novo Cliente
            </button>
          </div>

          {checkoutNotice && !infoMsg && (
            <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 font-medium">
              {checkoutNotice}
            </div>
          )}

          {infoMsg && (
            <div className="mb-5 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-sm text-blue-900">
              {infoMsg}
            </div>
          )}

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 font-medium">
              {error}
            </div>
          )}

          {mode === 'existing' ? (
            pendingManualAuth ? (
              <div className="space-y-5">
                <div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#23388F]/10 text-[#23388F] text-xs font-bold mb-2">
                    <KeyRound className="w-3.5 h-3.5" />
                    {pendingManualAuth.role === 'admin'
                      ? 'Acesso Administrador'
                      : pendingManualAuth.role === 'motoboy'
                      ? 'Acesso Motoboy'
                      : 'Atendimento Balcão'}
                  </span>
                  <h3 className="text-2xl font-bold text-slate-900">
                    {pendingManualAuth.hasManualPassword
                      ? 'Digite sua Senha de Acesso'
                      : 'Confirme seu Acesso'}
                  </h3>
                  <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                    Colaborador identificado:{' '}
                    <strong className="text-slate-800">
                      {pendingManualAuth.displayName || pendingManualAuth.phone}
                    </strong>
                  </p>
                </div>

                {pendingManualAuth.hasManualPassword ? (
                  <form onSubmit={handleManualPasswordSubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="manual-access-password"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Senha de Acesso Manual *
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="manual-access-password"
                          type={showManualPassword ? 'text' : 'password'}
                          required
                          autoFocus
                          value={manualPassword}
                          onChange={(e) => setManualPassword(e.target.value)}
                          placeholder="Digite a senha definida pelo administrador"
                          className="w-full pl-10 pr-10 py-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowManualPassword((prev) => !prev)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                          aria-label={showManualPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        >
                          {showManualPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1.5">
                        Esqueceu a senha? Solicite ao Administrador em Contas e Cargos &gt; Editar.
                      </p>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-3.5 px-6 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm sm:text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm disabled:opacity-60 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      {loading ? 'Verificando...' : 'Entrar com Senha'}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 space-y-1.5">
                    <p className="font-bold">Senha manual ainda não definida</p>
                    <p>
                      {pendingManualAuth.role === 'admin' ? (
                        <>
                          Esta conta de <strong>Administrador</strong> ainda não possui senha manual definida. Confirme o acesso pelo Google abaixo e, se desejar entrar depois apenas com celular e senha, defina sua senha em{' '}
                          <strong>Contas e Cargos &gt; Editar</strong>.
                        </>
                      ) : (
                        <>
                          O administrador ainda não definiu uma senha manual para esta conta em{' '}
                          <strong>Contas e Cargos &gt; Editar</strong>. Você pode confirmar seu acesso abaixo ou pedir a senha ao administrador.
                        </>
                      )}
                    </p>
                  </div>
                )}

                <div className="pt-2 space-y-2.5 border-t border-slate-200">
                  {pendingManualAuth.email && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        handleVerifiedRoleGoogleSignIn(
                          pendingManualAuth.email,
                          pendingManualAuth.role
                        )
                      }
                      className="w-full py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#23388F]" />
                      Confirmar Acesso com Google
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setPendingManualAuth(null);
                      setManualPassword('');
                      setError(null);
                    }}
                    className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Trocar número de celular
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <h3 className="text-2xl font-bold text-slate-900">
                    Acessar Rafinha Lanches
                  </h3>
                  <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                    Informe seu número de celular cadastrado para continuar.
                  </p>
                </div>

                <form onSubmit={handlePhoneFormSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-phone-input"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Número do Celular (WhatsApp com DDD) *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-phone-input"
                        type="tel"
                        required
                        autoComplete="tel"
                        value={loginPhone}
                        onChange={(e) => setLoginPhone(formatPhone(e.target.value))}
                        placeholder="Ex: (48) 99999-9999"
                        className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-6 rounded-xl bg-[#23388F] hover:bg-[#1a2c73] text-white font-bold text-sm sm:text-base transition-colors flex items-center justify-center gap-2.5 shadow-sm disabled:opacity-60 cursor-pointer"
                  >
                    <Phone className="w-4 h-4" />
                    {loading ? 'Entrando...' : 'Entrar com Celular'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                <div className="pt-3 border-t border-slate-200 flex flex-col gap-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-500">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#23388F] shrink-0" />
                      Equipe (Motoboy, Balcão e Admin) entra pelo celular + senha manual.
                    </span>
                    <button
                      type="button"
                      onClick={() => setMode('new')}
                      className="text-[#E11D23] font-semibold hover:underline cursor-pointer text-right shrink-0"
                    >
                      Novo Cliente? Cadastre-se
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleVerifiedRoleGoogleSignIn(undefined, 'admin')}
                    className="self-start text-[11px] font-semibold text-slate-500 hover:text-[#23388F] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    Acesso Administrador via conta Google
                  </button>
                </div>
              </div>
            )
          ) : (
            <form onSubmit={handleNewCustomerSubmit} className="space-y-4">
              <div>
                <h3 className="text-xl sm:text-2xl font-bold text-slate-900">
                  Cadastro de Novo Cliente
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  Cadastre seu número de celular e dados de entrega para pedir direto no site.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Nome e Sobrenome *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ex: João Silva"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    CPF *
                  </label>
                  <input
                    type="text"
                    required
                    value={cpf}
                    onChange={(e) => setCpf(formatCPF(e.target.value))}
                    placeholder="Ex: 000.000.000-00"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Número do Celular (WhatsApp) *
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(formatPhone(e.target.value))}
                    placeholder="Ex: (48) 99999-9999"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-[#23388F]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <AddressInputWithGps
                    label="Endereço padrão de entrega *"
                    value={address}
                    onChange={setAddress}
                    required
                    placeholder="Ex: Av. Santos Dumont, 120 - São Luiz - Criciúma/SC"
                    neighborhoodFees={financeSettings?.neighborhoodFees}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-6 rounded-xl bg-[#E11D23] hover:bg-[#c5161c] text-white font-semibold text-sm sm:text-base transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Salvando cadastro...' : 'Finalizar Cadastro e Entrar'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

