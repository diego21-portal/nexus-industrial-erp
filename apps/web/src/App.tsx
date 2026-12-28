import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { HealthPanel } from './HealthPanel';
import { hasStatus, identityApi, identityErrorMessage } from './identity-api';
import type { Session } from './identity-api';
import { OrganizationWorkspace } from './OrganizationWorkspace';

type AuthState =
  | { kind: 'checking' }
  | { kind: 'unavailable'; error: string }
  | { kind: 'signed-out'; notice?: string }
  | { kind: 'signed-in'; session: Session };

function LoginCover() {
  return (
    <div className="login-cover">
      <span className="login-cover__name">Nexus Industrial ERP</span>
      <p className="login-cover__title">Operaciones de planta</p>
      <p className="login-cover__copy">Coordiná órdenes, insumos y equipos desde el espacio de trabajo de tu organización.</p>
      <div className="login-cover__diagram" aria-hidden="true"><i /><i /><i /></div>
    </div>
  );
}

function LoginForm({ notice, onLogin }: { notice?: string; onLogin: (session: Session) => void }) {
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const email = String(values.get('email') ?? '').trim();
    const password = String(values.get('password') ?? '');
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      onLogin(await identityApi.login(email, password));
    } catch (failure) {
      if (hasStatus(failure, 401)) {
        setError('El correo o la contraseña son incorrectos.');
        const input = form.elements.namedItem('password');
        if (input instanceof HTMLInputElement) {
          input.value = '';
          input.focus();
        }
      } else {
        setError(identityErrorMessage(failure));
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <section className="panel login-panel" aria-labelledby="login-title">
      <h1 id="login-title">Iniciar sesión</h1>
      <p className="muted">Ingresá con tu cuenta para acceder a tus organizaciones.</p>
      {notice && <p className="feedback feedback--notice" role="status">{notice}</p>}
      <form className="form-stack" onSubmit={(event) => void submit(event)} aria-busy={pending}>
        <label className="field">
          <span>Correo electrónico</span>
          <input type="email" name="email" autoComplete="username" maxLength={254} required />
        </label>
        <label className="field">
          <span>Contraseña</span>
          <input type="password" name="password" autoComplete="current-password" maxLength={1024} required />
        </label>
        {error && <p className="feedback feedback--error" role="alert">{error}</p>}
        <button type="submit" disabled={pending}>{pending ? 'Ingresando…' : 'Ingresar'}</button>
      </form>
    </section>
  );
}

export function App() {
  const [state, setState] = useState<AuthState>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void identityApi.getSession(controller.signal).then(
      (session) => {
        if (!controller.signal.aborted) setState({ kind: 'signed-in', session });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState(hasStatus(error, 401)
          ? { kind: 'signed-out' }
          : { kind: 'unavailable', error: identityErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const updateSession = useCallback((session: Session) => setState({ kind: 'signed-in', session }), []);
  const expireSession = useCallback(
    () => setState({ kind: 'signed-out', notice: 'Tu sesión terminó. Volvé a ingresar.' }),
    [],
  );
  const signOut = useCallback(
    () => setState({ kind: 'signed-out', notice: 'Cerraste sesión.' }),
    [],
  );

  function retrySession() {
    setState({ kind: 'checking' });
    setAttempt((current) => current + 1);
  }

  return (
    <>
      <a className="skip-link" href="#main-content">Ir al contenido principal</a>
      <header className="site-header">
        <div className="page-width site-header__inner">
          <img className="brand-mark" src="/icons/nexus-192.png" alt="" width="36" height="36" />
          <span className="brand-wordmark">Nexus <span>Industrial ERP</span></span>
        </div>
      </header>
      <main className="page-width workspace" id="main-content" tabIndex={-1}>
        {state.kind === 'checking' && (
          <section className="panel access-status">
            <h1>Acceso</h1>
            <p className="muted" role="status">Comprobando sesión…</p>
          </section>
        )}
        {state.kind === 'unavailable' && (
          <section className="panel access-status">
            <h1>Acceso</h1>
            <p className="feedback feedback--error" role="alert">{state.error}</p>
            <button type="button" onClick={retrySession}>Volver a comprobar</button>
          </section>
        )}
        {state.kind === 'signed-out' && (
          <div className="login-layout">
            <LoginCover />
            <LoginForm notice={state.notice} onLogin={updateSession} />
          </div>
        )}
        {state.kind === 'signed-in' && (
          <OrganizationWorkspace
            key={state.session.user.id}
            session={state.session}
            onSessionExpired={expireSession}
            onSessionChange={updateSession}
            onSignOut={signOut}
          />
        )}
        <HealthPanel />
      </main>
    </>
  );
}
