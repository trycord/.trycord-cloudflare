// The Mobile application uses one document frame for all account gates.
// Challenges and recovery tokens stay in the mounted view; only a session
// returned after successful verification is handed to the shared store.
import { el } from '../../../packages/dom.js';
import { brandMark } from '../../../packages/brand.js';
import Api from '../../../packages/api.js';
import { withLegalVersions } from '../../../packages/legal.js';
import { State, applyToken, loadSession, refreshServers, refreshDms, refreshFriends, refreshNotifications, signOut } from '../../../packages/store.js';
import { TrycordConfig } from '../../../packages/config.js';
import realtime from '../../../packages/realtime.js';
import { navigate, path, publicPath } from '../../../packages/nav.js';
import { field } from '../ui.js';
import * as encrypted from '../../../js/ui/encrypted.js';
import { setLocalUserId } from '../../../packages/voiceSession.js';

export function renderAuth(ctx = {}) {
  const view = ctx.screen || (ctx.page && ctx.page.id) || 'login';
  let node;
  if (view === 'register') node = registerScreen();
  else if (view === 'twoStep') node = twoStepScreen();
  else if (view === 'forgot') node = forgotScreen();
  else if (view === 'resetPassword') node = resetScreen(ctx);
  else if (view === 'verifyEmail') node = verifyScreen(ctx);
  else node = signInScreen();
  return { node, raw: true };
}

function instanceHost() {
  try { return new URL(TrycordConfig.backendUrl()).host; } catch { return ''; }
}
function tokenFrom(ctx) {
  return (ctx.params && ctx.params.token) || (ctx.query && (typeof ctx.query.get === 'function' ? ctx.query.get('token') : ctx.query.token)) || '';
}
function input(name, props = {}) {
  return el('input', { class: 'm-input', name, ...props });
}
function password(name, label, autocomplete) {
  const control = input(name, { type: 'password', autocomplete, required: true, 'aria-label': label });
  const button = el('button', { type: 'button', class: 'm-auth__reveal', 'aria-label': 'Show ' + label.toLowerCase() }, 'Show');
  button.addEventListener('click', () => {
    const hide = control.getAttribute('type') === 'text';
    control.setAttribute('type', hide ? 'password' : 'text');
    button.textContent = hide ? 'Show' : 'Hide';
    button.setAttribute('aria-label', (hide ? 'Show ' : 'Hide ') + label.toLowerCase());
  });
  return { control, field: el('div', { class: 'm-auth__password' }, field(label, control), button) };
}
const submitButton = (text) => el('button', { class: 'm-go m-go--block', type: 'submit' }, text);
const message = () => el('p', { class: 'm-error', hidden: true, role: 'alert' });
const status = (text) => el('p', { class: 'm-auth__status', role: 'status' }, text);
const loginLink = () => el('a', { href: path('/login') }, 'Back to sign in');
function problem(error, failure, fallback) {
  error.textContent = (failure && failure.message) || fallback;
  error.hidden = false;
}
function formElement(nodes, submit) {
  const form = el('form', { class: 'm-auth__form', onSubmit: async (event) => {
    event.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    form.setAttribute('aria-busy', 'true');
    try { await submit(); } finally { form.removeAttribute('aria-busy'); }
  } }, nodes);
  return form;
}

function authShell(title, lede, content, secondary = null) {
  const name = typeof State.instance?.name === 'string' ? State.instance.name : '';
  const host = instanceHost();
  const heading = el('h1', { id: 'm-auth-heading' }, title);
  const summary = el('p', { class: 'm-auth__lede' }, lede);
  const phase = el('div', { class: 'm-auth__phase' }, content, secondary ? el('div', { class: 'm-auth__swap' }, secondary) : null);
  const node = el('main', { class: 'm-auth' },
    el('div', { class: 'm-auth__shell' },
      el('a', { class: 'm-auth__brand', href: publicPath('/') }, brandMark({ size: 28 }), el('span', null, 'Trycord')),
      el('section', { class: 'm-auth__panel', 'aria-labelledby': 'm-auth-heading' },
        el('div', { class: 'm-auth__instance' },
          el('span', { class: 'm-auth__instance-dot', 'aria-hidden': 'true' }),
          el('div', null, el('strong', null, (name || 'Trycord instance').slice(0, 100)), host ? el('small', null, host) : null)),
        el('header', { class: 'm-auth__title' }, heading, summary), phase),
      el('nav', { class: 'm-auth__links', 'aria-label': 'Papers and help' },
        el('a', { href: publicPath('/support') }, 'Support'),
        el('a', { href: publicPath('/status') }, 'Service status'))));
  return { node, show(nextTitle, nextSummary, nextContent, nextLink) {
    heading.textContent = nextTitle;
    summary.textContent = nextSummary;
    phase.replaceChildren(nextContent, nextLink ? el('div', { class: 'm-auth__swap' }, nextLink) : null);
    phase.dataset.stateChanged = '';
  } };
}

function afterSignIn() {
  document.documentElement.dataset.session = 'in';
  setLocalUserId(() => State.user?.id || '');
  encrypted.ready().catch(() => { /* the You screen reports it */ });
  Promise.allSettled([refreshServers(), refreshDms(), refreshFriends(), refreshNotifications()])
    .then(() => realtime.connect());
}
async function beginSession(answer) {
  applyToken(answer.token, answer.user);
  try { await loadSession(); }
  catch (error) {
    if (error?.code === 'MFA_REQUIRED' && State.mfaRequired) {
      navigate('/two-step', { replace: true });
      return;
    }
    throw error;
  }
  afterSignIn();
  navigate('/dms');
}

function challenge(frame, challengeToken, summary, back) {
  const code = input('code', { type: 'text', autocomplete: 'one-time-code', autocapitalize: 'off', spellcheck: 'false', required: true });
  const error = message();
  const go = submitButton('Finish signing in');
  const cancel = el('button', { type: 'button', onClick: back }, 'Back to sign in');
  frame.show('Two-step sign-in', summary, formElement([field('Two-step code', code),
    el('p', { class: 'm-auth__hint' }, 'Use a six-digit authenticator code or a recovery code.'), error, go], async () => {
    go.disabled = true;
    cancel.disabled = true;
    error.hidden = true;
    try {
      const out = await Api.twoFactorVerify({ challengeToken, code: code.value.trim() });
      if (frame.node.isConnected) await beginSession(out);
    } catch (failure) {
      problem(error, failure, 'Could not verify the code. Try again.');
      if (failure?.code === 'CHALLENGE_EXPIRED') code.disabled = true;
    } finally { go.disabled = code.disabled; cancel.disabled = false; }
  }), cancel);
  code.focus();
}

function signInScreen() {
  const username = input('username', { type: 'text', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', required: true });
  const pass = password('password', 'Password', 'current-password');
  const go = submitButton('Sign in');
  const error = message();
  const secondary = el('div', { class: 'm-auth__split' },
    el('a', { href: path('/register') }, 'Create account'),
    el('a', { href: path('/forgot') }, 'Forgot password?'));
  const signIn = formElement([field('Username or email', username), pass.field, error, go], async () => {
    go.disabled = true; error.hidden = true;
    try {
      const out = await Api.login({ username: username.value.trim(), password: pass.control.value });
      if (!frame.node.isConnected) return;
      if (out?.mfaRequired && out.challengeToken) {
        pass.control.value = '';
        challenge(frame, out.challengeToken, 'Confirm it’s you to finish signing in.', () => {
          frame.show('Sign in', 'Use your account on this instance.', signIn, secondary);
          username.focus();
        });
        return;
      }
      await beginSession(out);
    } catch (failure) {
      problem(error, failure, 'Could not sign in. Try again.');
    } finally { go.disabled = false; }
  });
  const frame = authShell('Sign in', 'Use your account on this instance.', signIn, secondary);
  return frame.node;
}

function registerScreen() {
  const username = input('username', { type: 'text', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', required: true });
  const email = input('email', { type: 'email', autocomplete: 'email' });
  const pass = password('password', 'Password', 'new-password');
  const reading = el('p', { class: 'm-auth__strength m-auth__hint', id: 'm-auth-password-hint' });
  pass.control.setAttribute('aria-describedby', 'm-auth-password-hint');
  pass.control.addEventListener('input', () => {
    reading.textContent = pass.control.value && pass.control.value.length < 10 ? 'Short. Aim for at least 10 characters.' : '';
  });
  const accepted = el('input', { class: 'm-auth__accept-box', type: 'checkbox', name: 'accepted', required: true });
  const accept = el('label', { class: 'm-auth__accept' }, accepted,
    el('span', null, 'I accept the ', el('a', { href: publicPath('/terms'), target: '_blank', rel: 'noopener noreferrer' }, 'Terms of Service'),
      ' and ', el('a', { href: publicPath('/privacy'), target: '_blank', rel: 'noopener noreferrer' }, 'Privacy Policy'), '.'));
  const go = submitButton('Create account');
  const error = message();
  const nodes = [field('Username', username), field('Email', email), el('p', { class: 'm-auth__hint' }, 'Some instances require an email address.'),
    pass.field, reading, accept, error, go];
  if (!State.legal) {
    problem(error, null, 'This instance did not return its current terms. Reload and try again.');
    go.disabled = true;
  }
  const frame = authShell('Create an account', 'Join this Trycord instance.', formElement(nodes, async () => {
    if (!accepted.checked || !State.legal) return;
    go.disabled = true; error.hidden = true;
    try {
      const out = await Api.register(withLegalVersions({
        username: username.value.trim(), email: email.value.trim(), password: pass.control.value,
      }, State.legal));
      if (!frame.node.isConnected) return;
      if (out?.pendingApproval) frame.show('Account created', 'An administrator needs to approve your account before you sign in.',
        status('Your registration is awaiting approval.'), loginLink());
      else if (out?.token) await beginSession(out);
      else navigate('/login', { replace: true });
    } catch (failure) { problem(error, failure, 'Could not create the account.'); }
    finally { go.disabled = false; }
  }), loginLink());
  return frame.node;
}

function forgotScreen() {
  const email = input('email', { type: 'email', autocomplete: 'email', required: true });
  const go = submitButton('Send reset link');
  const error = message();
  const frame = authShell('Forgot password', 'Enter the email address linked to your account.',
    formElement([field('Email', email), error, go], async () => {
      go.disabled = true; error.hidden = true;
      try {
        const out = await Api.forgotPassword({ email: email.value.trim() });
        if (frame.node.isConnected) frame.show('Check your email', 'You can return to sign in at any time.',
          status(out?.message || 'If an account exists for that email, it will receive a reset link.'), loginLink());
      } catch (failure) { problem(error, failure, 'Could not request a reset link.'); }
      finally { go.disabled = false; }
    }), loginLink());
  return frame.node;
}

function resetScreen(ctx) {
  const token = tokenFrom(ctx);
  if (!token) return incomplete('Reset password', 'This password reset link is incomplete.');
  const next = password('newPassword', 'New password', 'new-password');
  const again = password('confirmPassword', 'Confirm password', 'new-password');
  const go = submitButton('Reset password');
  const error = message();
  const frame = authShell('Reset password', 'Choose a new password for this instance.', formElement([next.field, again.field, error, go], async () => {
    if (next.control.value !== again.control.value) { problem(error, null, 'The passwords do not match.'); return; }
    go.disabled = true; error.hidden = true;
    try {
      const out = await Api.resetPassword({ token, newPassword: next.control.value, confirmPassword: again.control.value });
      if (!frame.node.isConnected) return;
      next.control.value = ''; again.control.value = '';
      history.replaceState(null, '', path('/login'));
      if (out?.mfaRequired && out.challengeToken) {
        challenge(frame, out.challengeToken, 'Your password has been changed. Complete your second factor to sign in.', () => navigate('/login', { replace: true }));
      } else {
        frame.show('Password changed', 'Use your new password to sign in.', status('Your password has been reset.'), loginLink());
      }
    } catch (failure) { problem(error, failure, 'Could not reset the password.'); }
    finally { go.disabled = false; }
  }), loginLink());
  return frame.node;
}

function verifyScreen(ctx) {
  const token = tokenFrom(ctx);
  if (!token) return incomplete('Verify email', 'This verification link is incomplete.');
  const go = submitButton('Verify email');
  const error = message();
  const frame = authShell('Verify email', 'Confirm the email address linked to your account.', formElement([error, go], async () => {
    go.disabled = true; error.hidden = true;
    try {
      await Api.verifyEmail({ token });
      if (!frame.node.isConnected) return;
      history.replaceState(null, '', path('/login'));
      frame.show('Email verified', 'Your account’s email address is confirmed.', status('You can now sign in.'), loginLink());
    } catch (failure) { problem(error, failure, 'Could not verify the email address.'); }
    finally { go.disabled = false; }
  }), loginLink());
  return frame.node;
}

function incomplete(title, copy) {
  return authShell(title, 'Open the complete link from your email to continue.',
    el('p', { class: 'm-error', role: 'alert' }, copy), loginLink()).node;
}

function twoStepScreen() {
  if (!State.mfaRequired) return authShell('Two-step sign-in', 'Start from sign in to use your authenticator or a recovery code.', null, loginLink()).node;
  const pass = password('password', 'Confirm your password', 'current-password');
  const code = input('code', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6 });
  const codeField = field('Six digits from your authenticator', code);
  const setupKey = el('code', { 'aria-label': 'Authenticator setup key' });
  const setupInfo = el('div', { class: 'm-auth__status' }, el('p', null, 'Add this setup key to your authenticator app.'), setupKey);
  const go = submitButton('Get setup key');
  const error = message();
  setupInfo.hidden = true; codeField.hidden = true;
  const leave = el('button', { type: 'button', onClick: () => { signOut({ local: true }); navigate('/login', { replace: true }); } }, 'Sign in again');
  const frame = authShell('Set up two-step sign-in', 'This instance requires an authenticator before you can continue.',
    formElement([setupInfo, pass.field, codeField, error, go], async () => {
      go.disabled = true; leave.disabled = true; pass.control.disabled = true; code.disabled = true; error.hidden = true;
      try {
        if (setupInfo.hidden) {
          const current = await Api.twoFactorStatus();
          if (current.enabled) {
            frame.show('Two-step sign-in is on', 'Sign in again to continue.', null, leave);
            return;
          }
          const out = await Api.twoFactorSetup({ password: pass.control.value });
          if (!frame.node.isConnected) return;
          setupKey.textContent = out.secret;
          pass.control.value = '';
          setupInfo.hidden = false; codeField.hidden = false; code.required = true;
          go.textContent = 'Turn on two-step';
          pass.control.disabled = false;
          pass.control.focus();
        } else {
          const out = await Api.twoFactorEnable({ password: pass.control.value, code: code.value.trim() });
          if (!frame.node.isConnected) return;
          const values = out?.recoveryCodes || [];
          const done = el('button', { class: 'm-go m-go--block', type: 'button', onClick: () => { signOut({ local: true }); navigate('/login', { replace: true }); } }, 'I saved the codes. Sign in again');
          frame.show('Save your recovery codes', 'Each code works once. Keep them somewhere safe; they won’t be shown again.',
            el('div', { class: 'm-auth__form' }, el('ul', { class: 'm-auth__codes', 'aria-label': 'Recovery codes' },
              values.map((value) => el('li', null, el('code', null, value)))), done));
          done.focus();
        }
      } catch (failure) { problem(error, failure, 'Could not set up two-step sign-in.'); }
      finally { go.disabled = false; leave.disabled = false; pass.control.disabled = false; code.disabled = false; }
    }), leave);
  return frame.node;
}
